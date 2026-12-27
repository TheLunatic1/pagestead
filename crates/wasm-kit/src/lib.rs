//! Pure functions over bytes and strings, shared by the browser editor (as WebAssembly),
//! the server (as WebAssembly) and the desktop shell (as a normal Rust dependency).
//!
//! The core modules use no wasm types so they are tested natively with `cargo test`.

mod image_ops;
mod sanitize;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use image_ops::{
    image_info, resize_image, ImageInfo, OutputFormat, SourceFormat, MAX_DIMENSION, MAX_PIXELS,
};
pub use sanitize::{sanitize_html, sanitize_svg, Profile};
