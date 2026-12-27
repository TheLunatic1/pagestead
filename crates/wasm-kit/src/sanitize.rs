use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use std::sync::OnceLock;

use ammonia::Builder;

/// What kind of content the caller expects back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Profile {
    /// Rich text and pasted HTML: formatting, links, lists, images, tables.
    RichText,
}

impl FromStr for Profile {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "rich-text" => Ok(Profile::RichText),
            other => Err(format!("unknown sanitize profile \"{other}\"")),
        }
    }
}

/// Cleans untrusted HTML. The output is safe to insert into a page as markup.
pub fn sanitize_html(input: &str, profile: Profile) -> String {
    match profile {
        Profile::RichText => rich_text().clean(input).to_string(),
    }
}

/// Raster types only: an SVG in a `data:` URL is a document, not a bitmap.
const DATA_IMAGE_PREFIXES: [&str; 5] = [
    "data:image/png",
    "data:image/jpeg",
    "data:image/gif",
    "data:image/webp",
    "data:image/avif",
];

const URL_ATTRIBUTES: [&str; 10] = [
    "href",
    "src",
    "cite",
    "longdesc",
    "poster",
    "background",
    "action",
    "formaction",
    "data",
    "xlink:href",
];

fn rich_text() -> &'static Builder<'static> {
    static BUILDER: OnceLock<Builder<'static>> = OnceLock::new();
    BUILDER.get_or_init(|| {
        // Ammonia's defaults already give the tag set we want (formatting, lists, links,
        // images, tables), drop <script>/<style> with their contents, allow no `style`
        // attribute and no event handlers, and add rel="noopener noreferrer" to links.
        let mut builder = Builder::default();
        builder
            // "data" has to be on the list for image sources; the filter below takes it
            // away again everywhere else.
            .url_schemes(HashSet::from(["http", "https", "mailto", "tel", "data"]))
            .link_rel(Some("noopener noreferrer"))
            .attribute_filter(|element, attribute, value| {
                if !URL_ATTRIBUTES.contains(&attribute) || !is_data_url(value) {
                    return Some(Cow::Borrowed(value));
                }
                let allowed = element == "img" && attribute == "src" && is_raster_data_url(value);
                allowed.then_some(Cow::Borrowed(value))
            });
        builder
    })
}

/// Reads the URL the way a browser does: leading control characters and spaces are skipped,
/// tabs and newlines are ignored anywhere, and the scheme is case-insensitive.
fn normalized_url_start(value: &str) -> String {
    value
        .trim_start_matches(|c: char| c <= ' ')
        .chars()
        .filter(|c| !matches!(c, '\t' | '\n' | '\r'))
        .take(32)
        .flat_map(char::to_lowercase)
        .collect()
}

fn is_data_url(value: &str) -> bool {
    normalized_url_start(value).starts_with("data:")
}

fn is_raster_data_url(value: &str) -> bool {
    let start = normalized_url_start(value);
    DATA_IMAGE_PREFIXES.iter().any(|prefix| {
        start
            .strip_prefix(prefix)
            // The type must end here, so "data:image/pngx" or "image/png+xml" do not pass.
            .is_some_and(|rest| rest.starts_with(';') || rest.starts_with(','))
    })
}

/// Cleans an untrusted SVG image so the file is safe to serve from the site's own origin,
/// where a visitor may open it as a document and not only see it in an `<img>`.
///
/// Kept: shapes, text, gradients, patterns, clips, masks, filters, animation and styling.
/// Removed: scripts and event handlers, `<foreignObject>`, links, metadata, every
/// reference to anything outside the file (only `#fragment` references and raster
/// `data:` images stay), and CSS that could reach outside it. The result is one `<svg>`
/// element, well-formed as XML. Fails when the input holds no `<svg>` element.
pub fn sanitize_svg(input: &str) -> Result<String, String> {
    let cleaned = svg_image().clean(input).to_string();
    finish_svg(&cleaned).ok_or_else(|| "not an SVG image".to_string())
}

const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";
const XLINK_NAMESPACE: &str = "http://www.w3.org/1999/xlink";

/// Names are spelled as the HTML parser writes them for SVG content (camel case).
const SVG_TAGS: [&str; 58] = [
    "svg",
    "g",
    "defs",
    "symbol",
    "use",
    "switch",
    "view",
    "title",
    "desc",
    "style",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "image",
    "text",
    "tspan",
    "textPath",
    "linearGradient",
    "radialGradient",
    "stop",
    "pattern",
    "clipPath",
    "mask",
    "marker",
    "filter",
    "feBlend",
    "feColorMatrix",
    "feComponentTransfer",
    "feComposite",
    "feConvolveMatrix",
    "feDiffuseLighting",
    "feDisplacementMap",
    "feDistantLight",
    "feDropShadow",
    "feFlood",
    "feFuncA",
    "feFuncB",
    "feFuncG",
    "feFuncR",
    "feGaussianBlur",
    "feMerge",
    "feMergeNode",
    "feMorphology",
    "feOffset",
    "fePointLight",
    "feSpecularLighting",
    "feSpotLight",
    "feTile",
    "feTurbulence",
    "animate",
    "animateMotion",
    "animateTransform",
    "mpath",
    "set",
];

/// Removed with everything inside them. Any other unknown element is unwrapped: its
/// allowed children stay.
const SVG_DROPPED_WITH_CONTENT: [&str; 3] = ["script", "foreignObject", "metadata"];

const SVG_ATTRIBUTES: [&str; 175] = [
    // Core and accessibility.
    "id",
    "class",
    "style",
    "lang",
    "role",
    "aria-label",
    "aria-hidden",
    "aria-labelledby",
    "aria-describedby",
    "version",
    "href",
    "xlink:href",
    // Geometry.
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "dx",
    "dy",
    "d",
    "points",
    "width",
    "height",
    "viewBox",
    "preserveAspectRatio",
    "transform",
    "pathLength",
    // Paint.
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-dasharray",
    "stroke-dashoffset",
    "stroke-opacity",
    "opacity",
    "color",
    "display",
    "visibility",
    "overflow",
    "paint-order",
    "vector-effect",
    "shape-rendering",
    "text-rendering",
    "image-rendering",
    "color-interpolation",
    "color-interpolation-filters",
    "mix-blend-mode",
    "isolation",
    // Clips, masks, markers.
    "clip-path",
    "clip-rule",
    "clipPathUnits",
    "mask",
    "maskUnits",
    "maskContentUnits",
    "mask-type",
    "marker-start",
    "marker-mid",
    "marker-end",
    "markerWidth",
    "markerHeight",
    "markerUnits",
    "refX",
    "refY",
    "orient",
    // Gradients and patterns.
    "gradientUnits",
    "gradientTransform",
    "spreadMethod",
    "fx",
    "fy",
    "fr",
    "offset",
    "stop-color",
    "stop-opacity",
    "patternUnits",
    "patternContentUnits",
    "patternTransform",
    // Text.
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "font-variant",
    "font-stretch",
    "text-anchor",
    "text-decoration",
    "letter-spacing",
    "word-spacing",
    "dominant-baseline",
    "alignment-baseline",
    "baseline-shift",
    "writing-mode",
    "textLength",
    "lengthAdjust",
    "startOffset",
    "rotate",
    // Filters.
    "filter",
    "filterUnits",
    "primitiveUnits",
    "in",
    "in2",
    "result",
    "stdDeviation",
    "mode",
    "type",
    "values",
    "operator",
    "k1",
    "k2",
    "k3",
    "k4",
    "scale",
    "xChannelSelector",
    "yChannelSelector",
    "flood-color",
    "flood-opacity",
    "lighting-color",
    "surfaceScale",
    "diffuseConstant",
    "specularConstant",
    "specularExponent",
    "kernelUnitLength",
    "azimuth",
    "elevation",
    "z",
    "pointsAtX",
    "pointsAtY",
    "pointsAtZ",
    "limitingConeAngle",
    "baseFrequency",
    "numOctaves",
    "seed",
    "stitchTiles",
    "radius",
    "order",
    "kernelMatrix",
    "divisor",
    "bias",
    "targetX",
    "targetY",
    "edgeMode",
    "preserveAlpha",
    "tableValues",
    "slope",
    "intercept",
    "amplitude",
    "exponent",
    // Animation.
    "attributeName",
    "attributeType",
    "begin",
    "dur",
    "end",
    "min",
    "max",
    "restart",
    "repeatCount",
    "repeatDur",
    "from",
    "to",
    "by",
    "calcMode",
    "keyTimes",
    "keySplines",
    "keyPoints",
    "additive",
    "accumulate",
    "path",
];

fn svg_image() -> &'static Builder<'static> {
    static BUILDER: OnceLock<Builder<'static>> = OnceLock::new();
    BUILDER.get_or_init(|| {
        let mut builder = Builder::empty();
        builder
            .tags(HashSet::from(SVG_TAGS))
            .clean_content_tags(HashSet::from(SVG_DROPPED_WITH_CONTENT))
            .generic_attributes(HashSet::from(SVG_ATTRIBUTES))
            .tag_attributes(HashMap::new())
            .tag_attribute_values(HashMap::new())
            .set_tag_attribute_values(HashMap::new())
            .link_rel(None)
            // Only so that a raster `data:` image can pass; the filter decides the rest.
            .url_schemes(HashSet::from(["data"]))
            .attribute_filter(|element, attribute, value| {
                let keep = match attribute {
                    // A reference may only point inside the file.
                    "href" | "xlink:href" => {
                        value.trim_start().starts_with('#')
                            || (element == "image" && is_raster_data_url(value))
                    }
                    // Animation must not be a way to write a link or a handler later.
                    "attributeName" => {
                        let name = value.trim().to_ascii_lowercase();
                        !(name.ends_with("href") || name.starts_with("on"))
                    }
                    "style" => css_stays_inside(value),
                    // fill="url(#paint)" and the like.
                    _ => !value.to_ascii_lowercase().contains("url(") || css_stays_inside(value),
                };
                keep.then_some(Cow::Borrowed(value))
            });
        builder
    })
}

/// Whether CSS text can be kept: it loads nothing from outside the file and uses no
/// spelling that could hide such a load from this check.
fn css_stays_inside(css: &str) -> bool {
    // An escape can spell `url` or `@import` without the letters.
    if css.contains('\\') {
        return false;
    }
    // A comment separates tokens exactly as a space does.
    let mut text = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        text.push_str(&rest[..start]);
        text.push(' ');
        rest = rest[start + 2..]
            .find("*/")
            .map_or("", |end| &rest[start + 2 + end + 2..]);
    }
    text.push_str(rest);
    let text = text.to_lowercase();

    const LOADS: [&str; 7] = [
        "@import",
        "@font-face",
        "image-set(",
        "image(",
        "src(",
        "expression(",
        "javascript:",
    ];
    if LOADS.iter().any(|word| text.contains(word)) {
        return false;
    }
    text.match_indices("url(").all(|(at, word)| {
        let target = text[at + word.len()..]
            .trim_start()
            .trim_start_matches(['"', '\'']);
        target.starts_with('#') || is_raster_data_url(target)
    })
}

/// One tag or one run of text of sanitized output. The serializer writes every tag as
/// `<name attr="value">` or `</name>`, with `"` and `<` escaped inside values and text,
/// which is what lets this be read without a parser.
enum Piece<'a> {
    Open { name: &'a str, tag: &'a str },
    Close { tag: &'a str },
    Text(&'a str),
}

fn pieces(markup: &str) -> Vec<Piece<'_>> {
    let mut out = Vec::new();
    let mut rest = markup;
    while !rest.is_empty() {
        if !rest.starts_with('<') {
            let end = rest.find('<').unwrap_or(rest.len());
            out.push(Piece::Text(&rest[..end]));
            rest = &rest[end..];
            continue;
        }
        let mut quoted = false;
        let end = rest
            .char_indices()
            .find(|&(_, c)| {
                if c == '"' {
                    quoted = !quoted;
                }
                c == '>' && !quoted
            })
            .map_or(rest.len(), |(at, _)| at + 1);
        let tag = &rest[..end];
        if tag.starts_with("</") {
            out.push(Piece::Close { tag });
        } else {
            let name = tag[1..]
                .split(|c: char| c.is_whitespace() || c == '>')
                .next()
                .unwrap_or("");
            out.push(Piece::Open { name, tag });
        }
        rest = &rest[end..];
    }
    out
}

/// Text of sanitized output back to what it stands for.
fn unescape(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&nbsp;", "\u{a0}")
        .replace("&amp;", "&")
}

/// Makes a file out of the cleaned markup: the first `<svg>` element alone, with the
/// namespaces a standalone file needs, and `<style>` kept only when its CSS stays inside.
fn finish_svg(cleaned: &str) -> Option<String> {
    let all = pieces(cleaned);
    let start = all
        .iter()
        .position(|piece| matches!(piece, Piece::Open { name: "svg", .. }))?;
    let Piece::Open { tag: root, .. } = &all[start] else {
        return None;
    };

    let mut body = String::with_capacity(cleaned.len());
    let mut depth = 1usize;
    let mut at = start + 1;
    while at < all.len() && depth > 0 {
        match &all[at] {
            Piece::Open { name: "style", tag } => {
                // To the matching end tag, whatever was put in between.
                let mut inner = 1usize;
                let mut end = at + 1;
                let mut plain = true;
                let mut css = String::new();
                while end < all.len() {
                    match &all[end] {
                        Piece::Open { .. } => {
                            inner += 1;
                            plain = false;
                        }
                        Piece::Close { .. } => {
                            inner -= 1;
                            if inner == 0 {
                                break;
                            }
                        }
                        Piece::Text(text) => css.push_str(text),
                    }
                    end += 1;
                }
                if end == all.len() {
                    return None;
                }
                if plain && css_stays_inside(&unescape(&css)) {
                    body.push_str(tag);
                    body.push_str(&css);
                    body.push_str("</style>");
                }
                at = end + 1;
                continue;
            }
            Piece::Open { tag, .. } => {
                depth += 1;
                body.push_str(tag);
            }
            Piece::Close { tag } => {
                depth -= 1;
                body.push_str(tag);
            }
            Piece::Text(text) => body.push_str(text),
        }
        at += 1;
    }
    if depth != 0 {
        return None;
    }

    // No namespace declaration passes the allow list, so these are the only ones.
    let mut out = format!("<svg xmlns=\"{SVG_NAMESPACE}\"");
    if body.contains(" xlink:") || root.contains(" xlink:") {
        out.push_str(&format!(" xmlns:xlink=\"{XLINK_NAMESPACE}\""));
    }
    out.push_str(&root["<svg".len()..]);
    out.push_str(&body);
    // The one named entity the HTML serializer writes that XML does not know.
    Some(out.replace("&nbsp;", "&#160;"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clean(input: &str) -> String {
        sanitize_html(input, Profile::RichText)
    }

    /// Fails if the output still holds a dangerous tag, attribute or URL scheme. Leftover
    /// words such as "alert(1)" as plain text are harmless and are not checked. The handler
    /// names are matched with a leading space, which is how an attribute appears in output.
    fn assert_inert(input: &str) {
        let out = clean(input).to_lowercase();
        for needle in [
            "<script",
            "javascript:",
            "vbscript:",
            " onerror",
            " onload",
            " onclick",
            " onmouseover",
            "<iframe",
            "<style",
            " style=",
            "<object",
            "<embed",
            "<svg",
            "<math",
            "<form",
            "<input",
            "<button",
            "<meta",
            "<link",
            "<base",
            "srcdoc",
            "data:text",
        ] {
            assert!(
                !out.contains(needle),
                "{needle:?} survived: {input:?} -> {out:?}"
            );
        }
    }

    #[test]
    fn keeps_normal_formatting() {
        let html = "<h2>Title</h2><p>Some <strong>bold</strong>, <em>italic</em> and <code>code</code>.</p>\
                    <ul><li>one</li><li>two</li></ul><ol><li>three</li></ol>\
                    <blockquote>quote</blockquote><pre>pre</pre><hr>";
        assert_eq!(clean(html), html);
    }

    #[test]
    fn keeps_tables() {
        let html = "<table><thead><tr><th>a</th></tr></thead><tbody><tr><td colspan=\"2\">b</td></tr></tbody></table>";
        assert_eq!(clean(html), html);
    }

    #[test]
    fn keeps_images_with_safe_sources() {
        let html = "<img src=\"https://example.com/a.png\" alt=\"data: is fine in alt text\" width=\"10\" height=\"20\">";
        assert_eq!(clean(html), html);
        assert_eq!(
            clean("<img src=\"/media/a.png\">"),
            "<img src=\"/media/a.png\">"
        );
    }

    #[test]
    fn links_get_rel_and_keep_safe_schemes() {
        assert_eq!(
            clean("<a href=\"https://example.com/x?y=1\" target=\"_blank\">x</a>"),
            "<a href=\"https://example.com/x?y=1\" rel=\"noopener noreferrer\">x</a>"
        );
        for href in [
            "mailto:a@example.com",
            "tel:+123",
            "/about",
            "#top",
            "http://example.com",
        ] {
            let out = clean(&format!("<a href=\"{href}\">x</a>"));
            assert!(
                out.contains(&format!("href=\"{href}\"")),
                "{href} was dropped: {out}"
            );
            assert!(out.contains("rel=\"noopener noreferrer\""));
        }
    }

    #[test]
    fn a_rel_supplied_by_the_author_is_replaced() {
        let out = clean("<a href=\"https://example.com\" rel=\"opener\">x</a>");
        assert_eq!(
            out,
            "<a href=\"https://example.com\" rel=\"noopener noreferrer\">x</a>"
        );
    }

    #[test]
    fn strips_script_and_its_content() {
        assert_eq!(
            clean("<p>a</p><script>alert(1)</script><p>b</p>"),
            "<p>a</p><p>b</p>"
        );
        assert_inert("<SCRIPT SRC=//evil.example/x.js></SCRIPT>");
        assert_inert("<scr<script>ipt>alert(1)</scr</script>ipt>");
        assert_inert("<script\n>alert(1)</script\n>");
        assert_inert("<p><script>alert(1)");
    }

    #[test]
    fn strips_style_elements_and_attributes() {
        assert_eq!(clean("<style>p{color:red}</style><p>a</p>"), "<p>a</p>");
        assert_eq!(clean("<p style=\"color:red\">a</p>"), "<p>a</p>");
        assert_inert("<p STYLE=\"background:url(javascript:alert(1))\">a</p>");
    }

    #[test]
    fn strips_event_handlers() {
        assert_eq!(
            clean("<img src=\"x.png\" onerror=\"alert(1)\">"),
            "<img src=\"x.png\">"
        );
        assert_inert("<img src=x OnErRoR=alert(1)>");
        assert_inert("<img src=x onerror\n=\n'alert(1)'>");
        assert_inert("<img/src=x/onerror=alert(1)>");
        assert_inert("<p onclick=\"alert(1)\" onmouseover=alert(1)>a</p>");
        assert_inert("<body onload=alert(1)><p>a</p></body>");
        assert_inert("<a href=\"https://example.com\" onclick=\"alert(1)\">x</a>");
    }

    #[test]
    fn strips_javascript_urls_in_every_disguise() {
        for href in [
            "javascript:alert(1)",
            "JaVaScRiPt:alert(1)",
            "  javascript:alert(1)",
            "\u{1}javascript:alert(1)",
            "java\tscript:alert(1)",
            "java\nscript:alert(1)",
            "java\r\nscript:alert(1)",
            "&#106;avascript:alert(1)",
            "&#x6A;avascript:alert(1)",
            "&#0000106avascript:alert(1)",
            "java&#9;script:alert(1)",
            "java&#x0A;script:alert(1)",
            "java&Tab;script:alert(1)",
            "javascript&colon;alert(1)",
            "javascript&#58;alert(1)",
            "vbscript:msgbox(1)",
            "data:text/html,<script>alert(1)</script>",
            "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
            " DATA:text/html,x",
            "da\tta:text/html,x",
        ] {
            let input = format!("<a href=\"{href}\">x</a>");
            let out = clean(&input);
            assert!(!out.contains("href"), "href survived: {input:?} -> {out:?}");
            assert_inert(&input);
        }
        assert_inert("<img src=\"javascript:alert(1)\">");
        assert_inert("<img src=javascript:alert(1)>");
    }

    #[test]
    fn data_urls_are_only_for_raster_image_sources() {
        let png = "<img src=\"data:image/png;base64,iVBORw0KGgo=\">";
        assert_eq!(clean(png), png);
        let webp = "<img src=\"data:image/webp;base64,UklGRg==\">";
        assert_eq!(clean(webp), webp);

        assert_eq!(
            clean("<img src=\"data:image/svg+xml,<svg onload=alert(1)>\">"),
            "<img>"
        );
        assert_eq!(clean("<img src=\"data:text/html,x\">"), "<img>");
        assert_eq!(clean("<img src=\"data:image/pngx,x\">"), "<img>");
        assert_eq!(
            clean("<a href=\"data:image/png;base64,iVBORw0KGgo=\">x</a>"),
            "<a rel=\"noopener noreferrer\">x</a>"
        );
        assert_eq!(
            clean("<blockquote cite=\"data:image/png;base64,AAAA\">x</blockquote>"),
            "<blockquote>x</blockquote>"
        );
    }

    #[test]
    fn strips_frames_embeds_and_document_level_tags() {
        assert_eq!(
            clean("<p>a</p><iframe src=\"https://evil.example\"></iframe>"),
            "<p>a</p>"
        );
        assert_inert("<IFRAME SRCDOC=\"<script>alert(1)</script>\"></IFRAME>");
        assert_inert("<object data=\"x.swf\"></object><embed src=\"x.swf\">");
        assert_inert(
            "<form action=\"https://evil.example\"><input name=a><button>go</button></form>",
        );
        assert_inert("<meta http-equiv=\"refresh\" content=\"0;url=javascript:alert(1)\">");
        assert_inert("<link rel=\"stylesheet\" href=\"https://evil.example/x.css\">");
        assert_inert("<base href=\"https://evil.example/\">");
    }

    #[test]
    fn strips_svg_and_mathml_vectors() {
        assert_inert("<svg onload=alert(1)><script>alert(1)</script></svg>");
        assert_inert("<svg><a xlink:href=\"javascript:alert(1)\"><text>x</text></a></svg>");
        assert_inert("<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>");
        assert_inert("<svg></p><style><a id=\"</style><img src=1 onerror=alert(1)>\">");
        assert_inert("<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\">");
    }

    #[test]
    fn nested_and_mixed_attacks() {
        assert_inert(
            "<p><b><i><a href=\"JAVASCRIPT:alert(1)\"><img src=x onerror=alert(1)></a></i></b></p>",
        );
        assert_inert("<table><tr><td><script>alert(1)</script><iframe></iframe></td></tr></table>");
        assert_inert("<<script>script>alert(1)<</script>/script>");
        assert_inert("<!--><script>alert(1)</script>-->");
        assert_inert("<![CDATA[<script>alert(1)</script>]]>");
    }

    #[test]
    fn text_is_escaped_not_dropped() {
        assert_eq!(clean("1 < 2 & 3 > 2"), "1 &lt; 2 &amp; 3 &gt; 2");
        assert_eq!(
            clean("&lt;script&gt;alert(1)&lt;/script&gt;"),
            "&lt;script&gt;alert(1)&lt;/script&gt;"
        );
        assert_eq!(clean(""), "");
    }

    #[test]
    fn unknown_tags_are_unwrapped_and_keep_their_text() {
        assert_eq!(
            clean("<custom-thing><p>kept</p></custom-thing>"),
            "<p>kept</p>"
        );
        assert_eq!(
            clean("<p class=\"x\" id=\"y\" data-n=\"z\">a</p>"),
            "<p>a</p>"
        );
    }

    #[test]
    fn output_is_stable_when_sanitized_twice() {
        for html in [
            "<p>a <b>b</b></p><img src=x onerror=alert(1)><a href=\"https://example.com\">x</a>",
            "<table><td>loose cell</table>",
            "<p>unclosed <em>emphasis",
        ] {
            let once = clean(html);
            assert_eq!(clean(&once), once);
        }
    }

    fn svg(input: &str) -> String {
        sanitize_svg(input).expect("an svg")
    }

    #[test]
    fn svg_keeps_a_drawing_as_it_is() {
        let out = svg(concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
            "<!DOCTYPE svg PUBLIC \"-//W3C//DTD SVG 1.1//EN\" \"http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd\">\n",
            "<!-- made by hand -->\n",
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" viewBox=\"0 0 10 10\" width=\"10\" height=\"10\">",
            "<defs><linearGradient id=\"g\" gradientUnits=\"userSpaceOnUse\"><stop offset=\"0\" stop-color=\"#f00\"/></linearGradient>",
            "<clipPath id=\"c\"><rect width=\"5\" height=\"5\"/></clipPath></defs>",
            "<title>A &amp; B</title>",
            "<path d=\"M0 0L10 10\" fill=\"url(#g)\" clip-path=\"url(#c)\" style=\"stroke: red\"/>",
            "<use xlink:href=\"#g\"/><use href=\"#c\"/>",
            "<text x=\"1\" y=\"2\" font-family=\"serif\">Hi <tspan>there</tspan></text>",
            "<animateTransform attributeName=\"transform\" type=\"rotate\" from=\"0\" to=\"360\" dur=\"1s\" repeatCount=\"indefinite\"/>",
            "</svg>\n",
        ));
        assert_eq!(
            out,
            concat!(
                "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" viewBox=\"0 0 10 10\" width=\"10\" height=\"10\">",
                "<defs><linearGradient id=\"g\" gradientUnits=\"userSpaceOnUse\"><stop offset=\"0\" stop-color=\"#f00\"></stop></linearGradient>",
                "<clipPath id=\"c\"><rect width=\"5\" height=\"5\"></rect></clipPath></defs>",
                "<title>A &amp; B</title>",
                "<path d=\"M0 0L10 10\" fill=\"url(#g)\" clip-path=\"url(#c)\" style=\"stroke: red\"></path>",
                "<use xlink:href=\"#g\"></use><use href=\"#c\"></use>",
                "<text x=\"1\" y=\"2\" font-family=\"serif\">Hi <tspan>there</tspan></text>",
                "<animateTransform attributeName=\"transform\" type=\"rotate\" from=\"0\" to=\"360\" dur=\"1s\" repeatCount=\"indefinite\"></animateTransform>",
                "</svg>",
            )
        );
        // Cleaning what is already clean changes nothing.
        assert_eq!(svg(&out), out);
    }

    #[test]
    fn svg_always_declares_its_namespace() {
        assert_eq!(
            svg("<svg viewBox=\"0 0 1 1\"><circle r=\"1\"/></svg>"),
            "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"><circle r=\"1\"></circle></svg>"
        );
        // A namespace of the author's choosing does not get through.
        let out = svg(
            "<svg xmlns=\"http://evil.example/\" xmlns:xlink=\"http://evil.example/\"><g/></svg>",
        );
        assert_eq!(
            out,
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><g></g></svg>"
        );
    }

    #[test]
    fn svg_loses_everything_that_runs_code() {
        for input in [
            "<svg onload=\"alert(1)\"><script>alert(1)</script><script href=\"//evil.example/x.js\"/></svg>",
            "<svg><g onclick=\"alert(1)\" onmouseover=\"alert(1)\"><circle r=\"1\" onfocus=\"alert(1)\"/></g></svg>",
            "<svg><a href=\"javascript:alert(1)\"><text>x</text></a><a xlink:href=\"javascript:alert(1)\"><text>y</text></a></svg>",
            "<svg><foreignObject><iframe src=\"javascript:alert(1)\"></iframe><body onload=\"alert(1)\"/></foreignObject></svg>",
            "<svg><set attributeName=\"href\" to=\"javascript:alert(1)\"/><animate attributeName=\"xlink:href\" values=\"javascript:alert(1)\"/></svg>",
            "<svg><set attributeName=\"onclick\" to=\"alert(1)\"/></svg>",
            "<svg><use href=\"data:image/svg+xml,&lt;svg onload='alert(1)'/&gt;#x\"/></svg>",
            "<svg><image href=\"data:image/svg+xml,&lt;svg onload='alert(1)'/&gt;\"/></svg>",
            "<svg><p><img src=x onerror=alert(1)></p><iframe src=\"javascript:alert(1)\"></iframe></svg>",
            "<svg></p><style><a id=\"</style><img src=1 onerror=alert(1)>\"></svg>",
            "<svg><style><![CDATA[</style><script>alert(1)</script>]]></style></svg>",
            "<svg><metadata><script>alert(1)</script></metadata><handler xmlns:ev=\"http://www.w3.org/2001/xml-events\" ev:event=\"load\">alert(1)</handler></svg>",
            "<svg><embed src=\"javascript:alert(1)\"/><object data=\"javascript:alert(1)\"/></svg>",
        ] {
            let out = svg(input).to_lowercase();
            for needle in [
                "<script",
                "javascript:",
                " onload",
                " onclick",
                " onerror",
                " onfocus",
                " onmouseover",
                "<foreignobject",
                "<iframe",
                "<img",
                "<a ",
                "<a>",
                "<embed",
                "<object",
                "<handler",
                "svg+xml",
                "attributename=\"href\"",
                "attributename=\"xlink:href\"",
                "attributename=\"onclick\"",
            ] {
                assert!(!out.contains(needle), "{needle:?} survived in {out:?} from {input:?}");
            }
            assert!(out.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\""), "{out}");
            assert!(out.ends_with("</svg>"), "{out}");
        }
    }

    #[test]
    fn svg_reaches_nothing_outside_the_file() {
        for input in [
            "<svg><image href=\"https://evil.example/track.png\"/><image xlink:href=\"//evil.example/t.png\"/></svg>",
            "<svg><use href=\"https://evil.example/sprite.svg#icon\"/><use xlink:href=\"other.svg#icon\"/></svg>",
            "<svg><rect fill=\"url(https://evil.example/p.svg#g)\" filter=\"url('//evil.example/f.svg#f')\"/></svg>",
            "<svg><rect style=\"fill: url(https://evil.example/p.svg#g)\"/></svg>",
            "<svg><rect style=\"background: u\\72l(https://evil.example/x)\"/></svg>",
            "<svg><style>@import url(https://evil.example/a.css);</style></svg>",
            "<svg><style>@import 'https://evil.example/a.css';</style></svg>",
            "<svg><style>@im/**/port 'https://evil.example/a.css'; rect { fill: url( \"https://evil.example/x\" ) }</style></svg>",
            "<svg><style>@font-face { font-family: x; src: url(https://evil.example/f.woff2) }</style></svg>",
            "<svg><style>rect { background: image-set('https://evil.example/x.png' 1x) }</style></svg>",
            "<svg><style>rect { fill: red } <g>nested</g></style></svg>",
            "<svg><feImage href=\"https://evil.example/x.png\"/></svg>",
        ] {
            let out = svg(input).to_lowercase();
            assert!(!out.contains("evil.example"), "{out:?} from {input:?}");
            assert!(!out.contains("other.svg"), "{out:?} from {input:?}");
            assert!(!out.contains("<style"), "{out:?} from {input:?}");
            assert!(!out.contains("</style"), "{out:?} from {input:?}");
        }
    }

    #[test]
    fn svg_keeps_styles_that_stay_inside_the_file() {
        let out = svg(concat!(
            "<svg><style type=\"text/css\"><![CDATA[\n",
            "/* brand */ .a > .b { fill: #f00; mask: url(#m); } .c { fill: url(\"#g\") }\n",
            "]]></style><rect class=\"a\"/>",
            "<image href=\"data:image/png;base64,iVBORw0KGgo=\" width=\"1\" height=\"1\"/></svg>",
        ));
        assert_eq!(
            out,
            concat!(
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><style type=\"text/css\">\n",
                "/* brand */ .a &gt; .b { fill: #f00; mask: url(#m); } .c { fill: url(\"#g\") }\n",
                "</style><rect class=\"a\"></rect>",
                "<image href=\"data:image/png;base64,iVBORw0KGgo=\" width=\"1\" height=\"1\"></image></svg>",
            )
        );
    }

    #[test]
    fn svg_output_is_one_element_of_well_formed_xml() {
        // Text and markup around the root, and a second root, are not part of the image.
        assert_eq!(
            svg("before <b>bold</b><svg><g/></svg> after <svg><rect/></svg>"),
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><g></g></svg>"
        );
        // Entities XML does not define are written as numbers; markup in text stays text.
        assert_eq!(
            svg("<svg><text>a&nbsp;b &lt;script&gt; &copy;</text></svg>"),
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><text>a&#160;b &lt;script&gt; \u{a9}</text></svg>"
        );
        // A `>` or a quote inside a value does not end the tag early.
        assert_eq!(
            svg("<svg><text aria-label='a > \"b\"'>x</text></svg>"),
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><text aria-label=\"a &gt; &quot;b&quot;\">x</text></svg>"
        );
        // Unclosed elements are closed.
        assert_eq!(
            svg("<svg><g><rect>"),
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><g><rect></rect></g></svg>"
        );
    }

    #[test]
    fn svg_refuses_what_is_not_an_svg() {
        for input in [
            "",
            "hello",
            "<p>text</p>",
            "<html><body><img src=x></body></html>",
            "<math><mi>x</mi></math>",
        ] {
            assert_eq!(
                sanitize_svg(input),
                Err("not an SVG image".to_string()),
                "{input:?}"
            );
        }
    }

    #[test]
    fn profile_names_parse() {
        assert_eq!("rich-text".parse::<Profile>(), Ok(Profile::RichText));
        assert!("svg".parse::<Profile>().is_err());
    }
}
