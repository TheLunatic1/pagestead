//! Where a site window may go. It shows pages written by anyone who can edit the site,
//! so it stays on its own Engine and everything else is handed to the system browser.

use tauri::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// Load it in the window.
    Stay,
    /// Do not load it here; open it in the system browser.
    External,
    /// Do not load it anywhere.
    Block,
}

/// The origin of one Engine: plain HTTP on the loopback address and its port.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EngineOrigin {
    pub port: u16,
}

impl EngineOrigin {
    pub fn base(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    /// Exact match on scheme, host and port. `localhost` is a different origin with
    /// different cookies, and user-info tricks (`http://127.0.0.1:1@evil/`) parse to
    /// another host, so neither passes.
    pub fn owns(&self, url: &Url) -> bool {
        url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port_or_known_default() == Some(self.port)
            && url.username().is_empty()
            && url.password().is_none()
    }

    pub fn decide(&self, url: &Url) -> Decision {
        if self.owns(url) {
            return Decision::Stay;
        }
        match url.scheme() {
            // Blank and srcdoc documents: frames the Studio builds itself.
            "about" => Decision::Stay,
            "http" | "https" | "mailto" => Decision::External,
            // file:, data:, javascript:, custom schemes of other programs, the shell's own
            // pages: nothing a site page should be able to open.
            _ => Decision::Block,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decide(url: &str) -> Decision {
        EngineOrigin { port: 4321 }.decide(&Url::parse(url).unwrap())
    }

    #[test]
    fn stays_on_its_own_engine() {
        assert_eq!(decide("http://127.0.0.1:4321/"), Decision::Stay);
        assert_eq!(
            decide("http://127.0.0.1:4321/_studio/pages?x=1#y"),
            Decision::Stay
        );
        assert_eq!(
            decide("http://127.0.0.1:4321/_auth/open?ticket=abc"),
            Decision::Stay
        );
        assert_eq!(decide("about:blank"), Decision::Stay);
        assert_eq!(decide("about:srcdoc"), Decision::Stay);
    }

    #[test]
    fn other_engines_and_look_alikes_are_external() {
        // Another site's Engine: a different origin, and not this window's business.
        assert_eq!(decide("http://127.0.0.1:4322/"), Decision::External);
        assert_eq!(decide("http://127.0.0.1/"), Decision::External);
        assert_eq!(decide("http://localhost:4321/"), Decision::External);
        assert_eq!(decide("https://127.0.0.1:4321/"), Decision::External);
        assert_eq!(
            decide("http://127.0.0.1:4321@example.com/"),
            Decision::External
        );
        assert_eq!(
            decide("http://127.0.0.1.example.com:4321/"),
            Decision::External
        );
        assert_eq!(decide("http://user@127.0.0.1:4321/"), Decision::External);
        assert_eq!(decide("https://example.com/docs"), Decision::External);
        assert_eq!(decide("mailto:someone@example.com"), Decision::External);
    }

    #[test]
    fn everything_else_is_blocked() {
        assert_eq!(
            decide("file:///C:/Windows/system32/calc.exe"),
            Decision::Block
        );
        assert_eq!(decide("javascript:alert(1)"), Decision::Block);
        assert_eq!(decide("data:text/html,<script>1</script>"), Decision::Block);
        assert_eq!(decide("tauri://localhost/index.html"), Decision::Block);
        assert_eq!(decide("ms-settings:privacy"), Decision::Block);
        assert_eq!(decide("ftp://example.com/x"), Decision::Block);
    }

    #[test]
    fn the_shell_page_is_external_not_reachable() {
        // On Windows the shell's own page is served as http://tauri.localhost: a site
        // window must never be able to navigate into it.
        assert_ne!(decide("http://tauri.localhost/index.html"), Decision::Stay);
    }

    #[test]
    fn base_address() {
        assert_eq!(EngineOrigin { port: 8080 }.base(), "http://127.0.0.1:8080");
    }
}
