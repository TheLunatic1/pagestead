// Naming the app's commands here puts them under the same access control as plugin
// commands: a window can call one only if a capability grants it by name. Without this
// list every local window could call every command.
const COMMANDS: &[&str] = &[
    "recent_sites",
    "forget_recent",
    "open_site_folder",
    "new_site",
    "open_recent",
    "clone_site",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("the Tauri build step failed");
}
