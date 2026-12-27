//! Site folders: identity, what is in them, and where the Engine executable lives.

use std::path::{Path, PathBuf};

/// The Engine executable's name beside the shell, as Tauri lays out an `externalBin`:
/// the target triple it carries in `src-tauri/binaries/` is removed when it is copied.
pub const SIDECAR: &str = "pagestead";

/// File name of a sidecar next to the shell's own executable.
pub fn sidecar_file_name(name: &str, windows: bool) -> String {
    if windows {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// The Engine beside `exe`. On macOS a bundled app keeps both in `Contents/MacOS`.
pub fn sidecar_path(exe: &Path) -> Option<PathBuf> {
    let dir = exe.parent()?;
    Some(dir.join(sidecar_file_name(SIDECAR, cfg!(windows))))
}

/// A folder as one comparable string: absolute, links resolved, and lower-cased where the
/// file system does not tell `Site` from `site`.
pub fn site_key(dir: &Path) -> String {
    let text = dir.to_string_lossy();
    let trimmed = text.trim_end_matches(['/', '\\']);
    // "C:" alone would mean "the current folder on C:", so a drive root keeps its slash.
    let kept = if trimmed.is_empty() || trimmed.ends_with(':') {
        &text[..(trimmed.len() + 1).min(text.len())]
    } else {
        trimmed
    };
    if cfg!(any(windows, target_os = "macos")) {
        kept.to_lowercase()
    } else {
        kept.to_string()
    }
}

/// FNV-1a, 64 bit. Written out because the result names windows and folders that must
/// stay the same across releases, which the standard library's hasher does not promise.
pub fn stable_hash(text: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

/// Sixteen hex digits that identify a site folder.
pub fn site_id(key: &str) -> String {
    format!("{:016x}", stable_hash(key))
}

pub const SITE_LABEL_PREFIX: &str = "site-";

/// Window label of a site. Stable, so the remembered size and position find it again.
pub fn site_label(key: &str) -> String {
    format!("{SITE_LABEL_PREFIX}{}", site_id(key))
}

/// The name shown before the Engine has reported the site's own.
pub fn folder_name(dir: &Path) -> String {
    dir.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| dir.to_string_lossy().into_owned())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderKind {
    /// Holds a site already.
    Site,
    /// Nothing of the person's in it: the Engine can put a starter site here.
    Empty,
    /// Holds other files. Opening it would write a starter site among them.
    Other,
}

/// Entries that do not make a folder "in use": what Git, the Engine and the OS leave.
const IGNORED: [&str; 7] = [
    ".git",
    ".gitignore",
    ".gitattributes",
    ".cms",
    ".ds_store",
    "thumbs.db",
    "desktop.ini",
];

pub fn classify(dir: &Path) -> std::io::Result<FolderKind> {
    if dir.join("cms.config.json").is_file() || dir.join("pages").is_dir() {
        return Ok(FolderKind::Site);
    }
    for entry in std::fs::read_dir(dir)? {
        let name = entry?.file_name().to_string_lossy().to_lowercase();
        if !IGNORED.contains(&name.as_str()) {
            return Ok(FolderKind::Other);
        }
    }
    Ok(FolderKind::Empty)
}

/// The folder named on the command line: the first argument after the program name that
/// is not an option, made absolute against `cwd`.
pub fn site_argument(args: &[String], cwd: &Path) -> Option<PathBuf> {
    let given = args
        .iter()
        .skip(1)
        .find(|arg| !arg.is_empty() && !arg.starts_with('-'))?;
    let path = Path::new(given);
    Some(if path.is_absolute() {
        path.to_path_buf()
    } else {
        cwd.join(path)
    })
}

/// A Git address as a person typed or pasted it, or why it cannot be one. Only what
/// must hold before it is handed on: the Engine decides which addresses Git may fetch.
pub fn clean_clone_url(input: &str) -> Result<String, String> {
    let url = input.trim();
    if url.is_empty() {
        return Err("Enter the address of a Git repository first.".into());
    }
    if url.len() > 2000 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("This does not look like the address of a Git repository.".into());
    }
    Ok(url.to_string())
}

/// The folder a repository is cloned into, named as `git clone` would name it: the
/// last part of the address without `.git`. Reduced to characters that are safe in a
/// file name everywhere; `site` when nothing is left.
pub fn clone_folder_name(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let last = path
        .trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\', ':'])
        .next()
        .unwrap_or("");
    let last = last.strip_suffix(".git").unwrap_or(last);
    let name: String = last
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .take(60)
        .collect();
    let name = name.trim_matches(['-', '.']);
    if name.is_empty() {
        "site".to_string()
    } else {
        name.to_string()
    }
}

/// Whether `dir` can receive a clone: not there yet, or a folder with nothing in it.
pub fn can_clone_into(dir: &Path) -> bool {
    match std::fs::read_dir(dir) {
        Ok(mut entries) => entries.next().is_none(),
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clone_addresses_are_trimmed_and_checked() {
        assert_eq!(
            clean_clone_url("  https://example.com/a/site.git \n").as_deref(),
            Ok("https://example.com/a/site.git")
        );
        assert!(clean_clone_url("   ").is_err());
        assert!(clean_clone_url("https://example.com/a b").is_err());
        assert!(clean_clone_url("https://example.com/a\u{0}b").is_err());
    }

    #[test]
    fn clone_folders_are_named_after_the_repository() {
        assert_eq!(clone_folder_name("https://example.com/me/My-Site.git"), "My-Site");
        assert_eq!(clone_folder_name("https://example.com/me/site/"), "site");
        assert_eq!(clone_folder_name("git@example.com:me/shop.git"), "shop");
        assert_eq!(clone_folder_name("ssh://git@example.com:22/me/blog"), "blog");
        assert_eq!(clone_folder_name("https://example.com/me/site.git?x=1#y"), "site");
        assert_eq!(clone_folder_name("C:\\repos\\bare.git"), "bare");
        assert_eq!(clone_folder_name("https://example.com/me/a b<c>.git"), "a-b-c");
        assert_eq!(clone_folder_name("https://example.com/me/..git"), "site");
        assert_eq!(clone_folder_name(""), "site");
    }

    #[test]
    fn clones_go_into_missing_or_empty_folders_only() {
        let dir = temp("clone target");
        assert!(can_clone_into(&dir));
        assert!(can_clone_into(&dir.join("not there yet")));
        std::fs::write(dir.join("notes.txt"), "mine").unwrap();
        assert!(!can_clone_into(&dir));
        assert!(!can_clone_into(&dir.join("notes.txt")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "cms desktop test {name} {}",
            crate::engine::random_token().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sidecar_file_names() {
        assert_eq!(sidecar_file_name("pagestead", true), "pagestead.exe");
        assert_eq!(sidecar_file_name("pagestead", false), "pagestead");
    }

    #[test]
    fn sidecar_sits_beside_the_shell() {
        let exe = Path::new("some").join("dir").join("pagestead-studio");
        let found = sidecar_path(&exe).unwrap();
        assert_eq!(found.parent(), exe.parent());
        let name = found.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(name, if cfg!(windows) { "pagestead.exe" } else { "pagestead" });
    }

    #[test]
    fn keys_ignore_trailing_separators() {
        let base = Path::new("work").join("My Site");
        let with_slash = format!("{}{}", base.display(), std::path::MAIN_SEPARATOR);
        assert_eq!(site_key(&base), site_key(Path::new(&with_slash)));
    }

    #[cfg(windows)]
    #[test]
    fn keys_ignore_case_on_windows_and_keep_drive_roots() {
        assert_eq!(
            site_key(Path::new("C:\\Sites\\Shop")),
            site_key(Path::new("c:\\sites\\shop\\"))
        );
        assert_eq!(site_key(Path::new("C:\\")), "c:\\");
    }

    #[test]
    fn labels_are_stable_and_distinct() {
        // A fixed value: changing the hash would orphan every remembered window.
        assert_eq!(stable_hash(""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(stable_hash("a"), 0xaf63_dc4c_8601_ec8c);
        let a = site_label("c:\\sites\\one");
        let b = site_label("c:\\sites\\two");
        assert_ne!(a, b);
        assert_eq!(a, site_label("c:\\sites\\one"));
        assert!(a.starts_with(SITE_LABEL_PREFIX));
        assert_eq!(a.len(), SITE_LABEL_PREFIX.len() + 16);
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    }

    #[test]
    fn classifies_folders() {
        let dir = temp("classify");
        assert_eq!(classify(&dir).unwrap(), FolderKind::Empty);
        std::fs::create_dir(dir.join(".git")).unwrap();
        std::fs::write(dir.join(".gitignore"), ".cms/\n").unwrap();
        assert_eq!(classify(&dir).unwrap(), FolderKind::Empty);
        std::fs::write(dir.join("notes.txt"), "mine").unwrap();
        assert_eq!(classify(&dir).unwrap(), FolderKind::Other);
        std::fs::create_dir(dir.join("pages")).unwrap();
        assert_eq!(classify(&dir).unwrap(), FolderKind::Site);
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(classify(&dir).is_err());
    }

    #[test]
    fn finds_the_folder_argument() {
        let cwd = std::env::temp_dir();
        let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(site_argument(&args(&["app"]), &cwd), None);
        assert_eq!(site_argument(&args(&["app", "--flag"]), &cwd), None);
        assert_eq!(
            site_argument(&args(&["app", "--flag", "my site"]), &cwd),
            Some(cwd.join("my site"))
        );
        let absolute = cwd.join("elsewhere");
        assert_eq!(
            site_argument(&args(&["app", &absolute.to_string_lossy()]), Path::new("x")),
            Some(absolute)
        );
    }

    #[test]
    fn folder_names() {
        assert_eq!(folder_name(&Path::new("a").join("My Site")), "My Site");
    }
}
