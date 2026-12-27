//! The list of recently opened sites, kept as a small JSON file in the app data folder.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::paths::site_key;

pub const MAX_RECENT: usize = 12;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentSite {
    pub path: String,
    pub name: String,
    /// Milliseconds since the Unix epoch.
    pub opened_at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct FileFormat {
    version: u32,
    sites: Vec<RecentSite>,
}

#[derive(Debug)]
pub struct RecentStore {
    file: PathBuf,
    sites: Vec<RecentSite>,
}

impl RecentStore {
    /// A missing or damaged file is an empty list: losing it costs nothing but the list.
    pub fn load(file: PathBuf) -> Self {
        let sites = std::fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str::<FileFormat>(&text).ok())
            .map(|data| data.sites)
            .unwrap_or_default();
        let mut store = Self {
            file,
            sites: Vec::new(),
        };
        // Through `insert`, so a hand-edited file cannot hold duplicates or grow without end.
        for site in sites.into_iter().rev() {
            store.insert(site);
        }
        store
    }

    pub fn list(&self) -> &[RecentSite] {
        &self.sites
    }

    fn insert(&mut self, site: RecentSite) {
        let key = site_key(Path::new(&site.path));
        self.sites
            .retain(|other| site_key(Path::new(&other.path)) != key);
        self.sites.insert(0, site);
        self.sites.truncate(MAX_RECENT);
    }

    /// Put a site at the top of the list and write the file.
    pub fn touch(&mut self, dir: &Path, name: &str, now_ms: u64) -> std::io::Result<()> {
        self.insert(RecentSite {
            path: dir.to_string_lossy().into_owned(),
            name: name.to_string(),
            opened_at: now_ms,
        });
        self.save()
    }

    pub fn forget(&mut self, dir: &Path) -> std::io::Result<()> {
        let key = site_key(dir);
        let before = self.sites.len();
        self.sites
            .retain(|site| site_key(Path::new(&site.path)) != key);
        if self.sites.len() == before {
            return Ok(());
        }
        self.save()
    }

    /// Written beside the real file and renamed over it, so a crash mid-write leaves the
    /// old list rather than half of a new one.
    fn save(&self) -> std::io::Result<()> {
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let data = FileFormat {
            version: 1,
            sites: self.sites.clone(),
        };
        let text = serde_json::to_string_pretty(&data).map_err(std::io::Error::other)?;
        let temp = self.file.with_extension("json.tmp");
        std::fs::write(&temp, text)?;
        std::fs::rename(&temp, &self.file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        std::env::temp_dir()
            .join(format!(
                "cms desktop recent {name} {}",
                crate::engine::random_token().unwrap()
            ))
            .join("recent.json")
    }

    fn cleanup(file: &Path) {
        std::fs::remove_dir_all(file.parent().unwrap()).ok();
    }

    #[test]
    fn starts_empty_and_round_trips() {
        let file = temp_file("round trip");
        let mut store = RecentStore::load(file.clone());
        assert!(store.list().is_empty());
        store.touch(Path::new("/sites/one"), "One", 10).unwrap();
        store.touch(Path::new("/sites/two"), "Two", 20).unwrap();

        let again = RecentStore::load(file.clone());
        let names: Vec<_> = again.list().iter().map(|site| site.name.as_str()).collect();
        assert_eq!(names, ["Two", "One"]);
        assert_eq!(again.list()[0].opened_at, 20);
        cleanup(&file);
    }

    #[test]
    fn reopening_moves_to_the_top_without_duplicates() {
        let file = temp_file("dedupe");
        let mut store = RecentStore::load(file.clone());
        store.touch(Path::new("/sites/one"), "One", 10).unwrap();
        store.touch(Path::new("/sites/two"), "Two", 20).unwrap();
        store
            .touch(Path::new("/sites/one/"), "One renamed", 30)
            .unwrap();
        let names: Vec<_> = store.list().iter().map(|site| site.name.as_str()).collect();
        assert_eq!(names, ["One renamed", "Two"]);
        cleanup(&file);
    }

    #[test]
    fn keeps_only_the_newest() {
        let file = temp_file("cap");
        let mut store = RecentStore::load(file.clone());
        for i in 0..(MAX_RECENT as u64 + 5) {
            store
                .touch(Path::new(&format!("/sites/{i}")), &format!("Site {i}"), i)
                .unwrap();
        }
        assert_eq!(store.list().len(), MAX_RECENT);
        assert_eq!(store.list()[0].name, format!("Site {}", MAX_RECENT + 4));
        assert_eq!(RecentStore::load(file.clone()).list().len(), MAX_RECENT);
        cleanup(&file);
    }

    #[test]
    fn forgets() {
        let file = temp_file("forget");
        let mut store = RecentStore::load(file.clone());
        store.touch(Path::new("/sites/one"), "One", 10).unwrap();
        store.forget(Path::new("/sites/absent")).unwrap();
        assert_eq!(store.list().len(), 1);
        store.forget(Path::new("/sites/one")).unwrap();
        assert!(store.list().is_empty());
        assert!(RecentStore::load(file.clone()).list().is_empty());
        cleanup(&file);
    }

    #[test]
    fn a_damaged_file_is_an_empty_list() {
        let file = temp_file("damaged");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "{ not json").unwrap();
        let mut store = RecentStore::load(file.clone());
        assert!(store.list().is_empty());
        store.touch(Path::new("/sites/one"), "One", 10).unwrap();
        assert_eq!(RecentStore::load(file.clone()).list().len(), 1);
        cleanup(&file);
    }

    #[test]
    fn file_uses_camel_case() {
        let file = temp_file("format");
        let mut store = RecentStore::load(file.clone());
        store.touch(Path::new("/sites/one"), "One", 10).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.contains("\"openedAt\": 10"));
        cleanup(&file);
    }
}
