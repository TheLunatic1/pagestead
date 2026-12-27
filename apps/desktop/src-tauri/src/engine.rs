//! One Engine process for one site: start it, learn when it is ready, stop it.
//!
//! The shell never reads what an Engine prints to learn anything. It chooses the port
//! and the owner token itself, asks `GET /_health` whether the Engine serves yet, and
//! gets the one-time sign-in ticket from `POST /_auth/ticket` with that token.
//!
//! An Engine runs for as long as the pipe that is its standard input stays open (it is
//! started with `--exit-on-stdin-close`). Stopping one means closing our end; a shell
//! that dies closes it without doing anything. `guard` holds the backstops.

use std::collections::VecDeque;
use std::fmt;
use std::io::{BufRead, BufReader, Read};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::guard;
use crate::paths::stable_hash;

/// A first start has to unpack a large executable and may be scanned by antivirus.
pub const START_TIMEOUT: Duration = Duration::from_secs(45);
/// How long an Engine gets to write out its state before it is ended outright.
pub const STOP_GRACE: Duration = Duration::from_secs(4);
/// Cloning is a network job; Git's own timeouts in the Engine end a stalled one.
pub const CLONE_TIMEOUT: Duration = Duration::from_secs(15 * 60);

const TAIL_LINES: usize = 30;
const TAIL_LINE_CHARS: usize = 400;

/// 256 random bits from the operating system, as 64 hex digits.
pub fn random_token() -> Result<String, getrandom::Error> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)?;
    let mut text = String::with_capacity(64);
    for byte in bytes {
        text.push_str(&format!("{byte:02x}"));
    }
    Ok(text)
}

/// The port a site is tried on first. Keeping a site on one port keeps its origin, and
/// with it what the Studio stores in the browser (panel layout and the like).
pub fn preferred_port(site_key: &str) -> u16 {
    20_000 + (stable_hash(site_key) % 20_000) as u16
}

fn loopback(port: u16) -> SocketAddrV4 {
    SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)
}

pub fn port_is_free(port: u16) -> bool {
    TcpListener::bind(loopback(port)).is_ok()
}

/// A loopback port nothing listens on: `preferred` when it is free, otherwise one the
/// operating system picks. The port is released again before the Engine binds it, so
/// another program can take it in between; `start` notices and tries once more.
pub fn pick_port(preferred: Option<u16>) -> std::io::Result<u16> {
    if let Some(port) = preferred {
        if port != 0 && port_is_free(port) {
            return Ok(port);
        }
    }
    Ok(TcpListener::bind(loopback(0))?.local_addr()?.port())
}

/// The ticket in the body of `POST /_auth/ticket`: `{"ticket":"<ticket>"}`.
pub fn parse_ticket(body: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let ticket = value.get("ticket")?.as_str()?;
    // It becomes part of an address: anything but these characters is not a ticket.
    let plain = ticket
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    (plain && ticket.len() >= 16).then(|| ticket.to_string())
}

/// The site's name in the body of `GET /_api/site`.
pub fn parse_site_name(body: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let name = value.get("name")?.as_str()?.trim();
    (!name.is_empty()).then(|| name.to_string())
}

/// The last lines a process wrote, for error messages.
#[derive(Debug, Default)]
pub struct Tail {
    lines: VecDeque<String>,
}

impl Tail {
    pub fn push(&mut self, line: &str) {
        let line = line.trim_end();
        if line.trim().is_empty() {
            return;
        }
        if self.lines.len() == TAIL_LINES {
            self.lines.pop_front();
        }
        self.lines
            .push_back(line.chars().take(TAIL_LINE_CHARS).collect());
    }

    pub fn text(&self) -> String {
        self.lines
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join("\n")
    }
}

#[derive(Debug)]
pub enum StartError {
    MissingSidecar(PathBuf),
    Random(String),
    Port(std::io::Error),
    Spawn(std::io::Error),
    Exited { status: ExitStatus, output: String },
    TimedOut { seconds: u64, output: String },
}

fn with_output(message: String, output: &str) -> String {
    if output.is_empty() {
        format!("{message}\n\nThe Engine printed nothing.")
    } else {
        format!("{message}\n\nThe Engine's last output:\n{output}")
    }
}

fn missing_sidecar(path: &Path) -> String {
    format!(
        "The Engine program is missing. It should be at:\n{}\n\nReinstall the app, or when working \
         from source run `bun run sidecar` in apps/desktop.",
        path.display()
    )
}

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingSidecar(path) => write!(f, "{}", missing_sidecar(path)),
            Self::Random(error) => {
                write!(f, "The system could not provide random numbers for the access token: {error}")
            }
            Self::Port(error) => write!(f, "No free local port could be found: {error}"),
            Self::Spawn(error) => write!(f, "The Engine could not be started: {error}"),
            Self::Exited { status, output } => {
                write!(f, "{}", with_output(format!("The Engine stopped while starting ({status})."), output))
            }
            Self::TimedOut { seconds, output } => write!(
                f,
                "{}",
                with_output(format!("The Engine did not answer within {seconds} seconds."), output)
            ),
        }
    }
}

/// A running Engine. Dropping it ends the process.
#[derive(Debug)]
pub struct Engine {
    child: Mutex<Child>,
    /// Our end of the Engine's standard input. Never written to: the Engine runs until
    /// this is closed, by `stop` or by the system when the shell is gone.
    lifeline: Mutex<Option<ChildStdin>>,
    port: u16,
    output: Arc<Mutex<Tail>>,
    stopping: AtomicBool,
}

pub struct Started {
    pub engine: Engine,
    /// Works once: the Engine swaps it for a session cookie at `/_auth/open`.
    pub ticket: String,
    /// The site's name as the Engine reports it.
    pub name: Option<String>,
}

/// Keep the last lines of `stream`. Reads to the end even when nobody asks for the
/// text: a full pipe would block the process on its next print.
fn collect<R: Read + Send + 'static>(stream: R, tail: Arc<Mutex<Tail>>) {
    std::thread::spawn(move || {
        for line in BufReader::new(stream).split(b'\n') {
            let Ok(bytes) = line else { break };
            if let Ok(mut tail) = tail.lock() {
                tail.push(&String::from_utf8_lossy(&bytes));
            }
        }
    });
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(3)))
        // Never through a proxy: these are loopback requests, and two carry the token.
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .build()
        .into()
}

/// Whether something that calls itself an Engine listens on `port`. No token is sent:
/// until `ticket` succeeds it is not known to be ours.
fn healthy(agent: &ureq::Agent, port: u16) -> bool {
    let url = format!("http://127.0.0.1:{port}/_health");
    matches!(agent.get(&url).call(), Ok(response) if response.status().as_u16() == 200)
}

/// A one-time sign-in ticket. A 200 also proves the listener is *our* Engine, since
/// nothing else on this machine knows the token.
fn ticket(agent: &ureq::Agent, port: u16, token: &str) -> Option<String> {
    let url = format!("http://127.0.0.1:{port}/_auth/ticket");
    let mut response = agent
        .post(&url)
        .header("Authorization", format!("Bearer {token}"))
        .send_empty()
        .ok()?;
    if response.status().as_u16() != 200 {
        return None;
    }
    parse_ticket(&response.body_mut().read_to_string().ok()?)
}

fn site_name(agent: &ureq::Agent, port: u16, token: &str) -> Option<String> {
    let url = format!("http://127.0.0.1:{port}/_api/site");
    let mut response = agent
        .get(&url)
        .header("Authorization", format!("Bearer {token}"))
        .call()
        .ok()?;
    if response.status().as_u16() != 200 {
        return None;
    }
    parse_site_name(&response.body_mut().read_to_string().ok()?)
}

/// A sidecar command with nothing of a terminal session's settings in it that could
/// widen what an Engine accepts.
fn sidecar_command(sidecar: &Path) -> Command {
    let mut command = Command::new(sidecar);
    command
        .env_remove("CMS_TOKEN")
        .env_remove("CMS_READONLY_TOKEN")
        .env_remove("CMS_AGENT_TOKEN")
        .env_remove("CMS_ALLOWED_HOSTS")
        .env_remove("CMS_ALLOWED_ORIGINS")
        .env_remove("PORT");
    command
}

impl Engine {
    /// Start an Engine for `dir` and wait until it serves. `preferred` is tried as the
    /// port first.
    pub fn start(
        sidecar: &Path,
        dir: &Path,
        preferred: Option<u16>,
        timeout: Duration,
    ) -> Result<Started, StartError> {
        if !sidecar.is_file() {
            return Err(StartError::MissingSidecar(sidecar.to_path_buf()));
        }
        let first = Self::start_on(
            sidecar,
            dir,
            pick_port(preferred).map_err(StartError::Port)?,
            timeout,
        );
        match first {
            // Another program took the port between our check and the Engine's bind.
            Err((StartError::Exited { .. }, port)) if !port_is_free(port) => {
                let port = pick_port(None).map_err(StartError::Port)?;
                Self::start_on(sidecar, dir, port, timeout).map_err(|(error, _)| error)
            }
            other => other.map_err(|(error, _)| error),
        }
    }

    fn start_on(
        sidecar: &Path,
        dir: &Path,
        port: u16,
        timeout: Duration,
    ) -> Result<Started, (StartError, u16)> {
        let fail = |error: StartError| (error, port);
        let token = random_token().map_err(|error| fail(StartError::Random(error.to_string())))?;

        let mut command = sidecar_command(sidecar);
        command
            .arg("dev")
            .arg(dir)
            .arg("--port")
            .arg(port.to_string())
            .arg("--exit-on-stdin-close")
            // In the environment, never on the command line: other programs of the same
            // user can read a process's arguments far more easily than its environment.
            .env("CMS_TOKEN", &token)
            .stdin(Stdio::piped())
            // The banner and the request log: nothing the shell needs.
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut child = guard::spawn(command).map_err(|error| fail(StartError::Spawn(error)))?;

        let output = Arc::new(Mutex::new(Tail::default()));
        if let Some(stderr) = child.stderr.take() {
            collect(stderr, output.clone());
        }
        let lifeline = child.stdin.take();
        let engine = Engine {
            child: Mutex::new(child),
            lifeline: Mutex::new(lifeline),
            port,
            output,
            stopping: AtomicBool::new(false),
        };

        let agent = agent();
        let deadline = Instant::now() + timeout;
        loop {
            if let Some(status) = engine.exited() {
                // Let the reader thread take in the last lines.
                std::thread::sleep(Duration::from_millis(100));
                return Err(fail(StartError::Exited {
                    status,
                    output: engine.output(),
                }));
            }
            // A listener that is healthy but refuses our token is someone else's Engine
            // on a port ours failed to bind; ours is about to exit and be reported above.
            if healthy(&agent, port) {
                if let Some(ticket) = ticket(&agent, port, &token) {
                    let name = site_name(&agent, port, &token);
                    return Ok(Started {
                        engine,
                        ticket,
                        name,
                    });
                }
            }
            if Instant::now() >= deadline {
                let output = engine.output();
                engine.stop(Duration::ZERO);
                return Err(fail(StartError::TimedOut {
                    seconds: timeout.as_secs(),
                    output,
                }));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// What the Engine last wrote to stderr.
    pub fn output(&self) -> String {
        self.output
            .lock()
            .map(|tail| tail.text())
            .unwrap_or_default()
    }

    /// The exit status once the process has ended by itself. `None` while it runs and
    /// while (or after) `stop` deals with it.
    pub fn exited(&self) -> Option<ExitStatus> {
        if self.stopping.load(Ordering::SeqCst) {
            return None;
        }
        self.child.lock().ok()?.try_wait().ok().flatten()
    }

    pub fn is_stopping(&self) -> bool {
        self.stopping.load(Ordering::SeqCst)
    }

    /// Stop the process: close its input, which asks it to finish its writes and exit,
    /// allow `grace` for that, then end it. Returns once the process is gone, whoever
    /// stopped it: a second caller waits for the first to finish.
    pub fn stop(&self, grace: Duration) {
        let first = !self.stopping.swap(true, Ordering::SeqCst);
        // The first caller holds this lock for the whole stop.
        let mut child = self
            .child
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !first {
            return;
        }
        drop(
            self.lifeline
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .take(),
        );
        if grace.is_zero() || !guard::wait_for_exit(&mut child, grace) {
            guard::kill(&mut child);
        }
        let _ = child.wait();
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.stop(Duration::ZERO);
    }
}

#[derive(Debug)]
pub enum CloneError {
    MissingSidecar(PathBuf),
    Spawn(std::io::Error),
    Failed { output: String },
    TimedOut { minutes: u64 },
}

impl fmt::Display for CloneError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingSidecar(path) => write!(f, "{}", missing_sidecar(path)),
            Self::Spawn(error) => write!(f, "The Engine could not be started: {error}"),
            Self::Failed { output } if output.is_empty() => {
                write!(f, "The repository could not be cloned.")
            }
            Self::Failed { output } => write!(f, "{output}"),
            Self::TimedOut { minutes } => write!(
                f,
                "Cloning did not finish within {minutes} minutes and was stopped."
            ),
        }
    }
}

/// Run `pagestead clone <url> <dir>` and wait for it. `dir` must be missing or empty; the
/// Engine checks the address and never asks for a password.
pub fn clone_repo(
    sidecar: &Path,
    url: &str,
    dir: &Path,
    timeout: Duration,
) -> Result<(), CloneError> {
    if !sidecar.is_file() {
        return Err(CloneError::MissingSidecar(sidecar.to_path_buf()));
    }
    let mut command = sidecar_command(sidecar);
    command
        .arg("clone")
        // Whatever the address looks like, it is an argument and not an option.
        .arg("--")
        .arg(url)
        .arg(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = guard::spawn(command).map_err(CloneError::Spawn)?;
    let output = Arc::new(Mutex::new(Tail::default()));
    if let Some(stderr) = child.stderr.take() {
        collect(stderr, output.clone());
    }
    if !guard::wait_for_exit(&mut child, timeout) {
        guard::kill(&mut child);
        let _ = child.wait();
        return Err(CloneError::TimedOut {
            minutes: timeout.as_secs() / 60,
        });
    }
    let status = child.wait().map_err(CloneError::Spawn)?;
    if status.success() {
        return Ok(());
    }
    // Let the reader thread take in the last lines.
    std::thread::sleep(Duration::from_millis(100));
    let output = output.lock().map(|tail| tail.text()).unwrap_or_default();
    Err(CloneError::Failed { output })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn tokens_are_long_random_and_plain() {
        let a = random_token().unwrap();
        let b = random_token().unwrap();
        assert_eq!(a.len(), 64);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(a, b);
        // 32 bytes from a working generator are never this uniform.
        let distinct: std::collections::HashSet<char> = a.chars().collect();
        assert!(distinct.len() > 4);
    }

    #[test]
    fn picks_a_free_port() {
        let port = pick_port(None).unwrap();
        assert_ne!(port, 0);
        assert!(port_is_free(port));
        // Bindable, which is the point.
        let listener = TcpListener::bind(loopback(port)).unwrap();
        assert!(!port_is_free(port));
        drop(listener);
    }

    #[test]
    fn prefers_the_given_port_and_avoids_a_taken_one() {
        let held = TcpListener::bind(loopback(0)).unwrap();
        let taken = held.local_addr().unwrap().port();
        let other = pick_port(Some(taken)).unwrap();
        assert_ne!(other, taken);
        drop(held);
        assert_eq!(pick_port(Some(taken)).unwrap(), taken);
        assert_ne!(pick_port(Some(0)).unwrap(), 0);
    }

    #[test]
    fn preferred_ports_are_stable_and_unprivileged() {
        let port = preferred_port("c:\\sites\\shop");
        assert_eq!(port, preferred_port("c:\\sites\\shop"));
        assert!((20_000..40_000).contains(&port));
        assert_ne!(port, preferred_port("c:\\sites\\blog"));
    }

    #[test]
    fn reads_the_ticket_from_the_answer() {
        let ticket = "Zm9vYmFyYmF6cXV4-_0123456789abcdefghijklmnop";
        assert_eq!(
            parse_ticket(&format!(r#"{{"ticket":"{ticket}"}}"#)).as_deref(),
            Some(ticket)
        );
        assert_eq!(parse_ticket(r#"{"ticket":"short"}"#), None);
        assert_eq!(parse_ticket(r#"{"ticket":7}"#), None);
        assert_eq!(parse_ticket(r#"{"error":{"code":"unauthorized"}}"#), None);
        // Never a way to put something else into the sign-in address.
        assert_eq!(
            parse_ticket(r#"{"ticket":"aaaaaaaaaaaaaaaaaaaa&next=//example.com"}"#),
            None
        );
        assert_eq!(parse_ticket("<html>"), None);
    }

    #[test]
    fn reads_the_site_name() {
        assert_eq!(
            parse_site_name(r#"{"id":"shop","name":"My Shop","seq":3}"#).as_deref(),
            Some("My Shop")
        );
        assert_eq!(parse_site_name(r#"{"name":"  "}"#), None);
        assert_eq!(parse_site_name(r#"{"name":7}"#), None);
        assert_eq!(parse_site_name("<html>"), None);
    }

    /// Answers each request on `listener` the way an Engine with owner token `token`
    /// would, as far as the shell's three requests go.
    fn fake_engine(listener: TcpListener, token: &'static str, requests: usize) {
        std::thread::spawn(move || {
            for stream in listener.incoming().take(requests) {
                let Ok(mut stream) = stream else { return };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut head = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    head.push_str(&line.to_ascii_lowercase());
                }
                let authorized = head.contains(&format!("authorization: bearer {token}"));
                let (status, body) = if head.starts_with("get /_health ") {
                    ("200 OK", r#"{"status":"ok"}"#)
                } else if !authorized {
                    ("401 Unauthorized", r#"{"error":{"code":"unauthorized"}}"#)
                } else if head.starts_with("post /_auth/ticket ") {
                    ("200 OK", r#"{"ticket":"0123456789abcdefghijklmnopqrstuv"}"#)
                } else {
                    ("200 OK", r#"{"id":"shop","name":"My Shop"}"#)
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
    }

    #[test]
    fn asks_a_listening_engine_for_health_ticket_and_name() {
        let listener = TcpListener::bind(loopback(0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        fake_engine(listener, "right-token", 5);
        let agent = agent();
        assert!(healthy(&agent, port));
        assert_eq!(ticket(&agent, port, "wrong-token"), None);
        assert_eq!(
            ticket(&agent, port, "right-token").as_deref(),
            Some("0123456789abcdefghijklmnopqrstuv")
        );
        assert_eq!(site_name(&agent, port, "wrong-token"), None);
        assert_eq!(
            site_name(&agent, port, "right-token").as_deref(),
            Some("My Shop")
        );
    }

    #[test]
    fn nothing_listening_is_not_healthy() {
        let port = pick_port(None).unwrap();
        assert!(!healthy(&agent(), port));
    }

    #[test]
    fn the_tail_keeps_the_last_lines() {
        let mut tail = Tail::default();
        tail.push("   ");
        for i in 0..(TAIL_LINES + 5) {
            tail.push(&format!("line {i}\r\n"));
        }
        let text = tail.text();
        assert_eq!(text.lines().count(), TAIL_LINES);
        assert!(text.starts_with("line 5\n"));
        assert!(text.ends_with(&format!("line {}", TAIL_LINES + 4)));
        tail.push(&"x".repeat(TAIL_LINE_CHARS * 2));
        assert_eq!(tail.text().lines().last().unwrap().len(), TAIL_LINE_CHARS);
    }

    #[test]
    fn a_missing_engine_is_reported_with_its_path() {
        let missing = std::env::temp_dir().join("no such engine here");
        let error = Engine::start(
            &missing,
            &std::env::temp_dir(),
            None,
            Duration::from_secs(1),
        )
        .err()
        .expect("must fail");
        assert!(matches!(error, StartError::MissingSidecar(_)));
        assert!(error.to_string().contains("no such engine here"));

        let error = clone_repo(
            &missing,
            "https://example.com/site.git",
            &std::env::temp_dir().join("never made"),
            Duration::from_secs(1),
        )
        .expect_err("must fail");
        assert!(error.to_string().contains("no such engine here"));
    }

    #[test]
    fn start_errors_quote_the_output() {
        let error = StartError::TimedOut {
            seconds: 45,
            output: "boom".into(),
        };
        let text = error.to_string();
        assert!(text.contains("45 seconds") && text.contains("boom"));
        let silent = StartError::TimedOut {
            seconds: 1,
            output: String::new(),
        };
        assert!(silent.to_string().contains("printed nothing"));
    }

    #[test]
    fn a_failed_clone_says_what_git_said() {
        let failed = CloneError::Failed {
            output: "the address is not a Git URL".into(),
        };
        assert_eq!(failed.to_string(), "the address is not a Git URL");
        let silent = CloneError::Failed {
            output: String::new(),
        };
        assert!(silent.to_string().contains("could not be cloned"));
    }
}
