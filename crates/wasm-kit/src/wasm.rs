//! JavaScript bindings. Thin on purpose: parse the arguments, call the core, map the error.

use wasm_bindgen::prelude::*;

use crate::{OutputFormat, Profile};

fn js_error(message: String) -> JsError {
    JsError::new(&message)
}

#[wasm_bindgen(js_name = sanitizeHtml)]
pub fn sanitize_html(html: &str, profile: &str) -> Result<String, JsError> {
    let profile: Profile = profile.parse().map_err(js_error)?;
    Ok(crate::sanitize_html(html, profile))
}

#[wasm_bindgen(js_name = sanitizeSvg)]
pub fn sanitize_svg(svg: &str) -> Result<String, JsError> {
    crate::sanitize_svg(svg).map_err(js_error)
}

#[wasm_bindgen(js_name = resizeImage)]
pub fn resize_image(
    bytes: &[u8],
    max_width: u32,
    max_height: u32,
    format: &str,
    quality: u8,
) -> Result<Vec<u8>, JsError> {
    let format: OutputFormat = format.parse().map_err(js_error)?;
    crate::resize_image(bytes, max_width, max_height, format, quality).map_err(js_error)
}

/// Returns JSON (`{"width":1,"height":1,"format":"png"}`) so no wasm-side object has to be
/// freed by the caller. The format is one of a fixed set of words, so no escaping is needed.
#[wasm_bindgen(js_name = imageInfo)]
pub fn image_info(bytes: &[u8]) -> Result<String, JsError> {
    let info = crate::image_info(bytes).map_err(js_error)?;
    Ok(format!(
        "{{\"width\":{},\"height\":{},\"format\":\"{}\"}}",
        info.width,
        info.height,
        info.format.as_str()
    ))
}
