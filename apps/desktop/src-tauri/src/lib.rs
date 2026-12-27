//! Pagestead, the desktop shell.
//!
//! The shell owns no site logic. For every site folder a person opens it starts one
//! Engine (the `pagestead` executable shipped beside it), waits until that Engine serves, and
//! shows the Studio the Engine serves in a native window. Closing the window stops the
//! Engine; no Engine outlives the shell (see `guard`).
//!
//! Two kinds of window exist and they are trusted differently:
//!
//! - `launcher`: the start screen, a page shipped inside the app. It may call the few
//!   commands in this file and nothing else.
//! - `site-…`: remote content from an Engine on the loopback address. It shows pages
//!   that anyone who can edit the site has written, so it gets no access to the shell at
//!   all: no capability names these windows, and the commands below refuse them anyway.

mod engine;
mod guard;
mod nav;
mod paths;
mod recent;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::webview::{Color, NewWindowResponse};
use tauri::{
    AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use engine::{Engine, CLONE_TIMEOUT, START_TIMEOUT, STOP_GRACE};
use nav::{Decision, EngineOrigin};
use paths::{FolderKind, SITE_LABEL_PREFIX};
use recent::RecentStore;

const PRODUCT: &str = "Pagestead";
const LAUNCHER: &str = "launcher";
/// The window background, shown until a page has painted.
const BACKGROUND: Color = Color(15, 15, 15, 255);

struct OpenSite {
    key: String,
    label: String,
    name: String,
    engine: Engine,
}

struct Shell {
    /// Where the Engine executable should be; `None` if our own path is unknown.
    sidecar: Option<PathBuf>,
    /// Open sites by folder key.
    sites: Mutex<HashMap<String, Arc<OpenSite>>>,
    /// Folders whose Engine is being started, so a second request does not start another.
    starting: Mutex<HashSet<String>>,
    recent: Mutex<RecentStore>,
    /// Sites whose window has closed and whose Engine is being stopped. Kept so that an
    /// app that quits at that moment still waits for them.
    closing: Mutex<Vec<Arc<OpenSite>>>,
    /// Label of the window that last had the focus: the one a menu command is meant for.
    focused: Mutex<Option<String>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // A panic elsewhere must not take the whole shell down with poisoned locks.
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Removes a folder from `starting` however the attempt ends.
struct Starting<'a> {
    shell: &'a Shell,
    key: String,
}

impl Drop for Starting<'_> {
    fn drop(&mut self) {
        lock(&self.shell.starting).remove(&self.key);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Open,
    New,
}

// --- Windows ---------------------------------------------------------------------------

fn focus(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn show_launcher(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LAUNCHER) {
        focus(&window);
        return;
    }
    let built = WebviewWindowBuilder::new(app, LAUNCHER, WebviewUrl::App("index.html".into()))
        .title(PRODUCT)
        .inner_size(760.0, 560.0)
        .min_inner_size(520.0, 420.0)
        .background_color(BACKGROUND)
        .center()
        .build();
    if let Err(error) = built {
        eprintln!("the start window could not be created: {error}");
    }
}

fn parent_window(app: &AppHandle) -> Option<WebviewWindow> {
    let label = lock(&app.state::<Shell>().focused).clone();
    label
        .and_then(|label| app.get_webview_window(&label))
        .or_else(|| app.get_webview_window(LAUNCHER))
}

fn show_error(app: &AppHandle, title: &str, message: &str) {
    let mut dialog = app
        .dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Error);
    if let Some(window) = parent_window(app) {
        dialog = dialog.parent(&window);
    }
    dialog.blocking_show();
}

fn open_external(app: &AppHandle, url: &tauri::Url) {
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("could not open {url} in the system browser: {error}");
    }
}

fn site_window(
    app: &AppHandle,
    site: &OpenSite,
    ticket: &str,
) -> Result<WebviewWindow, Box<dyn std::error::Error>> {
    let origin = EngineOrigin {
        port: site.engine.port(),
    };
    // The Engine redeems the ticket, sets its own session cookie (HttpOnly, so page
    // scripts never see it) and redirects to the Studio. The ticket is dead after this
    // one request; the owner token never enters the window at all.
    let url: tauri::Url = format!("{}/_auth/open?ticket={ticket}", origin.base()).parse()?;

    let mut builder = WebviewWindowBuilder::new(app, &site.label, WebviewUrl::External(url))
        .title(format!("{} - {PRODUCT}", site.name))
        .inner_size(1360.0, 860.0)
        .min_inner_size(900.0, 560.0)
        .background_color(BACKGROUND)
        .center()
        // The shell's own handler for files dropped on the window replaces the web
        // page's drag and drop on Windows, and the Studio is built on dragging.
        .disable_drag_drop_handler();

    // Cookies belong to a host, not to a host and port, so two Engines on 127.0.0.1
    // would overwrite each other's session cookie in a shared profile. Every site gets a
    // browser profile of its own.
    let id = paths::site_id(&site.key);
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.data_directory(app.path().app_local_data_dir()?.join("sites").join(&id));
    }
    #[cfg(target_os = "macos")]
    {
        // macOS has no per-window data folder; it names data stores by 16 bytes.
        let mut store = [0u8; 16];
        store[..8].copy_from_slice(&paths::stable_hash(&site.key).to_be_bytes());
        store[8..].copy_from_slice(&paths::stable_hash(&id).to_be_bytes());
        builder = builder.data_store_identifier(store);
    }

    let on_navigation = app.clone();
    let on_new_window = app.clone();
    let window = builder
        .on_navigation(move |url| match origin.decide(url) {
            Decision::Stay => true,
            Decision::External => {
                open_external(&on_navigation, url);
                false
            }
            Decision::Block => false,
        })
        // `window.open` and target="_blank": never a second window of ours, which would
        // be a window without these rules. Pages of the site and outside links go to the
        // system browser.
        .on_new_window(move |url, _features| {
            if origin.owns(&url) || origin.decide(&url) == Decision::External {
                open_external(&on_new_window, &url);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(window)
}

// --- Opening and closing sites -------------------------------------------------------------

/// Open the site in `dir`, or focus its window when it is open already. Blocks until the
/// window exists; must not run on the main thread.
fn open_site(app: &AppHandle, dir: &Path, mode: Mode) -> Result<(), String> {
    let shell = app.state::<Shell>();
    let dir = dunce::canonicalize(dir)
        .ok()
        .filter(|dir| dir.is_dir())
        .ok_or_else(|| format!("This folder does not exist:\n{}", dir.display()))?;
    let key = paths::site_key(&dir);

    if let Some(site) = lock(&shell.sites).get(&key).cloned() {
        if let Some(window) = app.get_webview_window(&site.label) {
            focus(&window);
        }
        return Ok(());
    }
    if !lock(&shell.starting).insert(key.clone()) {
        return Ok(());
    }
    let _starting = Starting {
        shell: &shell,
        key: key.clone(),
    };

    let kind = paths::classify(&dir).map_err(|error| {
        format!(
            "This folder could not be read:\n{}\n\n{error}",
            dir.display()
        )
    })?;
    match (mode, kind) {
        (_, FolderKind::Site) | (_, FolderKind::Empty) => {}
        (Mode::New, FolderKind::Other) => {
            return Err(format!(
                "A new site needs an empty folder, and this one already has files in it:\n{}\n\n\
                 Choose \"New site\" again and make a new folder for it.",
                dir.display()
            ));
        }
        (Mode::Open, FolderKind::Other) => {
            let mut dialog = app
                .dialog()
                .message(format!(
                    "There is no site in this folder yet:\n{}\n\nA starter site (a pages folder and a few \
                     settings files) will be added next to the files that are already there.",
                    dir.display()
                ))
                .title("Start a site in this folder?")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom("Start a site here".into(), "Cancel".into()));
            if let Some(window) = parent_window(app) {
                dialog = dialog.parent(&window);
            }
            if !dialog.blocking_show() {
                return Ok(());
            }
        }
    }

    let sidecar = shell
        .sidecar
        .clone()
        .ok_or("The app could not work out where it is installed, so it cannot find the Engine.")?;
    let started = Engine::start(
        &sidecar,
        &dir,
        Some(engine::preferred_port(&key)),
        START_TIMEOUT,
    )
    .map_err(|error| error.to_string())?;

    let site = Arc::new(OpenSite {
        label: paths::site_label(&key),
        name: started.name.unwrap_or_else(|| paths::folder_name(&dir)),
        key: key.clone(),
        engine: started.engine,
    });
    // Registered before the window exists, so the window's close event always finds it.
    lock(&shell.sites).insert(key.clone(), site.clone());
    if let Err(error) = site_window(app, &site, &started.ticket) {
        lock(&shell.sites).remove(&key);
        site.engine.stop(STOP_GRACE);
        return Err(format!(
            "The window for this site could not be created: {error}"
        ));
    }
    watch(app.clone(), site.clone());

    if let Err(error) = lock(&shell.recent).touch(&dir, &site.name, now_ms()) {
        eprintln!("the list of recent sites could not be saved: {error}");
    }
    Ok(())
}

/// `open_site`, with failures shown to the person. If that leaves the app without any
/// window (it was started with a folder that would not open), the start window appears,
/// so the app is never running invisibly.
fn open_and_report(app: &AppHandle, dir: &Path, mode: Mode) {
    if let Err(message) = open_site(app, dir, mode) {
        show_error(app, "The site could not be opened", &message);
    }
    if app.webview_windows().is_empty() {
        show_launcher(app);
    }
}

/// Notice an Engine that ends by itself: its window would otherwise sit there dead.
fn watch(app: AppHandle, site: Arc<OpenSite>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(500));
        if site.engine.is_stopping() {
            return;
        }
        let Some(status) = site.engine.exited() else {
            continue;
        };
        let shell = app.state::<Shell>();
        let ours = lock(&shell.sites)
            .get(&site.key)
            .is_some_and(|open| Arc::ptr_eq(open, &site));
        if !ours {
            return;
        }
        lock(&shell.sites).remove(&site.key);
        let output = site.engine.output();
        let detail = if output.is_empty() {
            String::new()
        } else {
            format!("\n\nIts last output:\n{output}")
        };
        show_error(
            &app,
            "The Engine stopped",
            &format!(
                "The Engine serving \"{}\" stopped unexpectedly ({status}). Its window will close; your \
                 site files are as they were last written. Open the site again to continue.{detail}",
                site.name
            ),
        );
        if let Some(window) = app.get_webview_window(&site.label) {
            let _ = window.destroy();
        }
        if app.webview_windows().is_empty() {
            show_launcher(&app);
        }
        return;
    });
}

/// The window of a site is gone: stop its Engine.
fn close_site(app: &AppHandle, label: &str) {
    let shell = app.state::<Shell>();
    let site = {
        let mut sites = lock(&shell.sites);
        let key = sites
            .values()
            .find(|site| site.label == label)
            .map(|site| site.key.clone());
        key.and_then(|key| sites.remove(&key))
    };
    if let Some(site) = site {
        lock(&shell.closing).push(site.clone());
        let app = app.clone();
        // Off the main thread: a polite stop waits for the Engine to finish writing.
        std::thread::spawn(move || {
            site.engine.stop(STOP_GRACE);
            lock(&app.state::<Shell>().closing).retain(|other| !Arc::ptr_eq(other, &site));
        });
    }
}

/// The app is ending: stop every Engine, all at once, and wait until they are gone.
fn stop_all(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let mut sites: Vec<_> = lock(&shell.sites).drain().map(|(_, site)| site).collect();
    sites.extend(lock(&shell.closing).iter().cloned());
    let stops: Vec<_> = sites
        .into_iter()
        .map(|site| std::thread::spawn(move || site.engine.stop(STOP_GRACE)))
        .collect();
    for stop in stops {
        let _ = stop.join();
    }
}

fn pick_folder(app: &AppHandle, title: &str) -> Option<PathBuf> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title(title)
        .set_can_create_directories(true);
    if let Some(window) = parent_window(app) {
        dialog = dialog.set_parent(&window);
    }
    dialog.blocking_pick_folder()?.into_path().ok()
}

fn pick_and_open(app: &AppHandle, mode: Mode) {
    let title = match mode {
        Mode::Open => "Open site folder",
        Mode::New => "New site: choose or make an empty folder",
    };
    if let Some(dir) = pick_folder(app, title) {
        open_and_report(app, &dir, mode);
    }
}

/// Clone `url` into a new folder inside one the person chooses, then open it. `Ok` also
/// when the person cancels; `Err` carries a message for the start window to show.
fn clone_and_open(app: &AppHandle, url: &str) -> Result<(), String> {
    let url = paths::clean_clone_url(url)?;
    let sidecar = app
        .state::<Shell>()
        .sidecar
        .clone()
        .ok_or("The app could not work out where it is installed, so it cannot find the Engine.")?;
    let Some(parent) = pick_folder(app, "Clone: choose the folder to put the site's folder in")
    else {
        return Ok(());
    };
    let dir = parent.join(paths::clone_folder_name(&url));
    if !paths::can_clone_into(&dir) {
        return Err(format!(
            "There is already a folder with files in it at:\n{}\n\nChoose another place, or open that \
             folder if it is the site you want.",
            dir.display()
        ));
    }
    engine::clone_repo(&sidecar, &url, &dir, CLONE_TIMEOUT).map_err(|error| error.to_string())?;
    open_and_report(app, &dir, Mode::Open);
    Ok(())
}

// --- Commands for the start window -----------------------------------------------------------

/// Defence in depth: the capability file already limits these commands to the start
/// window, and remote pages cannot call commands at all.
fn only_launcher(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == LAUNCHER {
        Ok(())
    } else {
        Err("not available in this window".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecentView {
    path: String,
    name: String,
    opened_at: u64,
    /// Whether the folder is still there.
    exists: bool,
}

#[tauri::command]
fn recent_sites(window: WebviewWindow, shell: State<'_, Shell>) -> Result<Vec<RecentView>, String> {
    only_launcher(&window)?;
    Ok(lock(&shell.recent)
        .list()
        .iter()
        .map(|site| RecentView {
            path: site.path.clone(),
            name: site.name.clone(),
            opened_at: site.opened_at,
            exists: Path::new(&site.path).is_dir(),
        })
        .collect())
}

#[tauri::command]
fn forget_recent(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    path: String,
) -> Result<(), String> {
    only_launcher(&window)?;
    lock(&shell.recent)
        .forget(Path::new(&path))
        .map_err(|error| error.to_string())
}

// The four below are `async` so that they run off the main thread: they show dialogs
// and wait for an Engine. They resolve when the attempt is over; errors of opening a
// site have been shown in a dialog by then, and a clone that failed is the command's
// error, which the start window shows beside the address the person typed.

#[tauri::command]
async fn open_site_folder(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    only_launcher(&window)?;
    pick_and_open(&app, Mode::Open);
    Ok(())
}

#[tauri::command]
async fn new_site(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    only_launcher(&window)?;
    pick_and_open(&app, Mode::New);
    Ok(())
}

#[tauri::command]
async fn open_recent(window: WebviewWindow, app: AppHandle, path: String) -> Result<(), String> {
    only_launcher(&window)?;
    // Only folders that are in the list: the page cannot use this to open arbitrary paths.
    let key = paths::site_key(Path::new(&path));
    let listed = lock(&app.state::<Shell>().recent)
        .list()
        .iter()
        .any(|site| paths::site_key(Path::new(&site.path)) == key);
    if !listed {
        return Err("not a recent site".into());
    }
    open_and_report(&app, Path::new(&path), Mode::Open);
    Ok(())
}

#[tauri::command]
async fn clone_site(window: WebviewWindow, app: AppHandle, url: String) -> Result<(), String> {
    only_launcher(&window)?;
    clone_and_open(&app, &url)
}

// --- Menu ------------------------------------------------------------------------------------

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(app, "open", "Open Site Folder…", true, Some("CmdOrCtrl+O"))?,
            &MenuItem::with_id(app, "new", "New Site…", true, Some("CmdOrCtrl+N"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "close", "Close Window", true, Some("CmdOrCtrl+W"))?,
            #[cfg(not(target_os = "macos"))]
            &PredefinedMenuItem::quit(app, Some("Exit"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?,
            #[cfg(debug_assertions)]
            &MenuItem::with_id(
                app,
                "devtools",
                "Toggle DevTools",
                true,
                Some("CmdOrCtrl+Shift+I"),
            )?,
        ],
    )?;
    #[cfg(target_os = "macos")]
    {
        // The first menu on macOS is the application's own.
        let application = Submenu::with_items(
            app,
            PRODUCT,
            true,
            &[
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::quit(app, None)?,
            ],
        )?;
        Menu::with_items(app, &[&application, &file, &edit, &view])
    }
    #[cfg(not(target_os = "macos"))]
    Menu::with_items(app, &[&file, &edit, &view])
}

fn on_menu(app: &AppHandle, id: &str) {
    let target = parent_window(app);
    match id {
        "open" | "new" => {
            let app = app.clone();
            let mode = if id == "new" { Mode::New } else { Mode::Open };
            std::thread::spawn(move || pick_and_open(&app, mode));
        }
        "close" => {
            if let Some(window) = target {
                let _ = window.close();
            }
        }
        "reload" => {
            if let Some(window) = target {
                let _ = window.reload();
            }
        }
        #[cfg(debug_assertions)]
        "devtools" => {
            if let Some(window) = target {
                if window.is_devtools_open() {
                    window.close_devtools();
                } else {
                    window.open_devtools();
                }
            }
        }
        _ => {}
    }
}

// --- Start -----------------------------------------------------------------------------------

pub fn run() {
    let app = tauri::Builder::default()
        // First, so that a second start hands over to the running app before doing
        // anything else: it passes its arguments along and exits.
        .plugin(tauri_plugin_single_instance::init(
            |app, args, cwd| match paths::site_argument(&args, Path::new(&cwd)) {
                Some(dir) => {
                    let app = app.clone();
                    std::thread::spawn(move || open_and_report(&app, &dir, Mode::Open));
                }
                None => show_launcher(app),
            },
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Remembers size and position per window label; a site's label never changes.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .menu(menu)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(true) => {
                let shell = window.state::<Shell>();
                *lock(&shell.focused) = Some(window.label().to_string());
            }
            WindowEvent::Destroyed if window.label().starts_with(SITE_LABEL_PREFIX) => {
                close_site(window.app_handle(), window.label());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            recent_sites,
            forget_recent,
            open_site_folder,
            new_site,
            open_recent,
            clone_site
        ])
        .setup(|app| {
            let sidecar = std::env::current_exe()
                .ok()
                .and_then(|exe| paths::sidecar_path(&exe));
            let recent = RecentStore::load(app.path().app_data_dir()?.join("recent-sites.json"));
            app.manage(Shell {
                sidecar,
                sites: Mutex::new(HashMap::new()),
                starting: Mutex::new(HashSet::new()),
                recent: Mutex::new(recent),
                closing: Mutex::new(Vec::new()),
                focused: Mutex::new(None),
            });

            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            match paths::site_argument(&args, &cwd) {
                Some(dir) => {
                    let handle = app.handle().clone();
                    std::thread::spawn(move || open_and_report(&handle, &dir, Mode::Open));
                }
                None => show_launcher(app.handle()),
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the app could not start");

    app.run(|app, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            // The last window closed while a site is still starting: its window is about
            // to appear, so this is not the end.
            if code.is_none() && !lock(&app.state::<Shell>().starting).is_empty() {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => stop_all(app),
        _ => {}
    });
}
