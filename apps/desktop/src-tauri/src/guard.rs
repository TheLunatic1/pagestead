//! Engines must not outlive the shell, however the shell ends.
//!
//! The first line of defence is the same on every system and needs nothing from it: an
//! Engine is started with `--exit-on-stdin-close` and a pipe as its standard input. The
//! shell holds the only writing end and never writes to it. When the shell lets go of
//! it (to stop that Engine) or stops existing (quit, crash, killed outright: the
//! operating system closes a dead process's handles), the Engine reads end-of-file,
//! writes out what it holds and exits. See `engine::Engine`.
//!
//! Behind that, for an Engine that is too stuck to notice:
//!
//! - **Windows**: every Engine is put in one Job Object flagged kill-on-close. The shell
//!   holds the only handle, so when the shell process ends for any reason the kernel
//!   closes the handle and ends every process in the job.
//! - **Linux**: each Engine asks the kernel to send it SIGTERM when its parent dies, and
//!   runs in its own process group so that whatever it started is ended with it.
//! - **macOS**: process groups only; the system has no parent-death signal, so there the
//!   closed pipe is what covers a shell that is killed outright.

use std::io;
use std::process::{Child, Command};
use std::time::{Duration, Instant};

/// Start `command` so that it dies with the shell.
pub fn spawn(mut command: Command) -> io::Result<Child> {
    imp::prepare(&mut command);
    let mut child = imp::spawn(command)?;
    if let Err(error) = imp::adopt(&child) {
        // An Engine we cannot tie to our own life is one we must not leave running.
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok(child)
}

/// Wait up to `grace` for the child to end by itself. Returns whether it has.
pub fn wait_for_exit(child: &mut Child, grace: Duration) -> bool {
    let deadline = Instant::now() + grace;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => return false,
        }
    }
}

/// End the child now, and with it whatever it started.
pub fn kill(child: &mut Child) {
    imp::kill_tree(child);
    let _ = child.kill();
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::io;
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command};
    use std::sync::OnceLock;

    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

    /// The job's handle as an integer (a raw pointer is not `Sync`). It is never closed:
    /// the kernel closing it when the process ends is the whole mechanism. It is not
    /// inheritable either, or an Engine would hold its own job open.
    static JOB: OnceLock<Result<usize, i32>> = OnceLock::new();

    fn job() -> io::Result<HANDLE> {
        let made = JOB.get_or_init(|| unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(io::Error::last_os_error().raw_os_error().unwrap_or(0));
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast::<c_void>(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                return Err(io::Error::last_os_error().raw_os_error().unwrap_or(0));
            }
            Ok(job as usize)
        });
        match made {
            Ok(job) => Ok(*job as HANDLE),
            Err(code) => Err(io::Error::from_raw_os_error(*code)),
        }
    }

    pub fn prepare(command: &mut Command) {
        // A console program started from a windowed one would flash a console window.
        command.creation_flags(CREATE_NO_WINDOW);
    }

    pub fn spawn(mut command: Command) -> io::Result<Child> {
        // Make the job first: if that fails, nothing has been started.
        job()?;
        command.spawn()
    }

    /// Processes the child starts from now on are born in the job. The child itself is
    /// outside it for the instant between `spawn` and this call.
    pub fn adopt(child: &Child) -> io::Result<()> {
        let job = job()?;
        if unsafe { AssignProcessToJobObject(job, child.as_raw_handle() as HANDLE) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// Nothing to do beyond ending the child: the job is shared by every Engine, so it
    /// cannot be used to end one of them, and what an Engine starts (git) is short-lived
    /// and ends with the shell at the latest.
    pub fn kill_tree(_child: &mut Child) {}
}

#[cfg(unix)]
mod imp {
    use std::io;
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command};

    pub fn prepare(command: &mut Command) {
        // Its own group, so the Engine and anything it starts (git) can be ended together.
        command.process_group(0);
        #[cfg(target_os = "linux")]
        {
            let shell = std::process::id();
            // Runs in the child between fork and exec: only async-signal-safe calls.
            unsafe {
                command.pre_exec(move || {
                    if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) != 0 {
                        return Err(io::Error::last_os_error());
                    }
                    // The shell may have died before the request was in place.
                    if libc::getppid() as u32 != shell {
                        return Err(io::Error::from_raw_os_error(libc::ESRCH));
                    }
                    Ok(())
                });
            }
        }
    }

    /// On Linux the parent-death signal fires when the *thread* that started the child
    /// ends, not the process. Engines are started from short-lived worker threads, so
    /// every spawn is handed to one thread that lives as long as the shell.
    #[cfg(target_os = "linux")]
    pub fn spawn(command: Command) -> io::Result<Child> {
        use std::sync::mpsc::{channel, Sender};
        use std::sync::{Mutex, OnceLock};

        type Job = (Command, Sender<io::Result<Child>>);
        static KEEPER: OnceLock<Mutex<Sender<Job>>> = OnceLock::new();

        let keeper = KEEPER.get_or_init(|| {
            let (send, receive) = channel::<Job>();
            std::thread::Builder::new()
                .name("engine-spawner".into())
                .spawn(move || {
                    for (mut command, reply) in receive {
                        let _ = reply.send(command.spawn());
                    }
                })
                .expect("the spawner thread could not be started");
            Mutex::new(send)
        });
        let (reply, result) = channel();
        keeper
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .send((command, reply))
            .map_err(|_| io::Error::other("the spawner thread has stopped"))?;
        result
            .recv()
            .map_err(|_| io::Error::other("the spawner thread has stopped"))?
    }

    #[cfg(not(target_os = "linux"))]
    pub fn spawn(mut command: Command) -> io::Result<Child> {
        command.spawn()
    }

    pub fn adopt(_child: &Child) -> io::Result<()> {
        Ok(())
    }

    pub fn kill_tree(child: &mut Child) {
        // Only while the child has not been reaped: after that its id may belong to
        // someone else. A negative id addresses the whole group, which the child leads.
        if matches!(child.try_wait(), Ok(None)) {
            unsafe { libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Stdio;

    /// A program that is on every machine and runs until its input ends, which is how
    /// an Engine started with `--exit-on-stdin-close` behaves.
    fn reader() -> Command {
        let mut command = Command::new("sort");
        command.stdin(Stdio::piped()).stdout(Stdio::null());
        command
    }

    #[test]
    fn a_child_ends_when_its_input_is_closed() {
        let mut child = spawn(reader()).expect("spawn");
        let input = child.stdin.take().expect("a piped stdin");
        assert!(
            !wait_for_exit(&mut child, Duration::from_millis(300)),
            "the child must run for as long as its input is held open"
        );
        drop(input);
        let exited = wait_for_exit(&mut child, Duration::from_secs(5));
        if !exited {
            kill(&mut child);
        }
        child.wait().unwrap();
        assert!(exited, "the child did not stop when its input was closed");
    }

    #[test]
    fn a_child_that_does_not_stop_can_be_ended() {
        let mut child = spawn(reader()).expect("spawn");
        let _held = child.stdin.take().expect("a piped stdin");
        assert!(child.try_wait().unwrap().is_none());
        kill(&mut child);
        assert!(wait_for_exit(&mut child, Duration::from_secs(5)));
    }
}
