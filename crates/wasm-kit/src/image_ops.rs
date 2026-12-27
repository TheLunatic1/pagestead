use std::io::Cursor;
use std::str::FromStr;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, RgbImage};

/// Largest accepted width or height of a source image, in pixels.
pub const MAX_DIMENSION: u32 = 16_384;
/// Largest accepted pixel count of a source image (200 MB once decoded to RGBA).
pub const MAX_PIXELS: u64 = 50_000_000;
/// Ceiling on what a decoder may allocate, so a small file cannot claim gigabytes.
const MAX_DECODER_ALLOC: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceFormat {
    Png,
    Jpeg,
    WebP,
    Gif,
}

impl SourceFormat {
    pub fn as_str(self) -> &'static str {
        match self {
            SourceFormat::Png => "png",
            SourceFormat::Jpeg => "jpeg",
            SourceFormat::WebP => "webp",
            SourceFormat::Gif => "gif",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutputFormat {
    Png,
    Jpeg,
    /// Lossless: the `image` crate has no lossy WebP encoder.
    WebP,
}

impl FromStr for OutputFormat {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "png" => Ok(OutputFormat::Png),
            "jpeg" => Ok(OutputFormat::Jpeg),
            "webp" => Ok(OutputFormat::WebP),
            other => Err(format!(
                "unsupported output format \"{other}\" (use png, jpeg or webp)"
            )),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImageInfo {
    /// Width as displayed, after any EXIF rotation.
    pub width: u32,
    /// Height as displayed, after any EXIF rotation.
    pub height: u32,
    pub format: SourceFormat,
}

struct Opened<'a> {
    decoder: Box<dyn ImageDecoder + 'a>,
    orientation: Orientation,
    info: ImageInfo,
}

/// Reads the header only. Fails on unknown formats and on images over the size limits.
fn open(bytes: &[u8]) -> Result<Opened<'_>, String> {
    let guessed = image::guess_format(bytes).map_err(|_| "unrecognized image data".to_string())?;
    let format = match guessed {
        ImageFormat::Png => SourceFormat::Png,
        ImageFormat::Jpeg => SourceFormat::Jpeg,
        ImageFormat::WebP => SourceFormat::WebP,
        ImageFormat::Gif => SourceFormat::Gif,
        other => return Err(format!("unsupported image format {other:?}")),
    };

    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(MAX_DECODER_ALLOC);

    let mut reader = ImageReader::with_format(Cursor::new(bytes), guessed);
    reader.limits(limits);
    let mut decoder: Box<dyn ImageDecoder + '_> = Box::new(
        reader
            .into_decoder()
            .map_err(|e| format!("cannot read image: {e}"))?,
    );

    let (width, height) = decoder.dimensions();
    if width == 0 || height == 0 {
        return Err("image has no pixels".to_string());
    }
    if width > MAX_DIMENSION || height > MAX_DIMENSION {
        return Err(format!(
            "image is {width}x{height}; the limit is {MAX_DIMENSION} pixels per side"
        ));
    }
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(format!(
            "image is {width}x{height}; the limit is {MAX_PIXELS} pixels in total"
        ));
    }

    // A broken EXIF block should not make the picture unusable.
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let (width, height) = if swaps_axes(orientation) {
        (height, width)
    } else {
        (width, height)
    };

    Ok(Opened {
        decoder,
        orientation,
        info: ImageInfo {
            width,
            height,
            format,
        },
    })
}

fn swaps_axes(orientation: Orientation) -> bool {
    matches!(
        orientation,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    )
}

/// Size and format of an image, read from its header without decoding the pixels.
pub fn image_info(bytes: &[u8]) -> Result<ImageInfo, String> {
    open(bytes).map(|opened| opened.info)
}

/// Scales an image down to fit inside `max_width` x `max_height`, keeping its aspect ratio,
/// and encodes it as `format`. An image that already fits is re-encoded at its own size.
///
/// `quality` (1 to 100) applies to JPEG only; PNG and WebP output is lossless.
/// EXIF rotation is applied to the pixels, since the output carries no metadata.
/// Animated GIFs give their first frame.
pub fn resize_image(
    bytes: &[u8],
    max_width: u32,
    max_height: u32,
    format: OutputFormat,
    quality: u8,
) -> Result<Vec<u8>, String> {
    if max_width == 0 || max_height == 0 {
        return Err("max_width and max_height must be at least 1".to_string());
    }

    let Opened {
        decoder,
        orientation,
        info,
    } = open(bytes)?;
    let mut img =
        DynamicImage::from_decoder(decoder).map_err(|e| format!("cannot decode image: {e}"))?;
    img.apply_orientation(orientation);

    let (width, height) = fit_within(info.width, info.height, max_width, max_height);
    let img = to_8_bit(img);
    let img = if (width, height) == (info.width, info.height) {
        img
    } else {
        img.resize_exact(width, height, FilterType::Lanczos3)
    };

    let mut out = Vec::new();
    let encoded = match format {
        OutputFormat::Png => img.write_with_encoder(PngEncoder::new(&mut out)),
        OutputFormat::WebP => img.write_with_encoder(WebPEncoder::new_lossless(&mut out)),
        OutputFormat::Jpeg => without_alpha(img).write_with_encoder(JpegEncoder::new_with_quality(
            &mut out,
            quality.clamp(1, 100),
        )),
    };
    encoded.map_err(|e| format!("cannot encode image: {e}"))?;
    Ok(out)
}

/// The largest size with the source's aspect ratio that fits the box, never above the source.
fn fit_within(width: u32, height: u32, max_width: u32, max_height: u32) -> (u32, u32) {
    if width <= max_width && height <= max_height {
        return (width, height);
    }
    let (w, h, mw, mh) = (
        u64::from(width),
        u64::from(height),
        u64::from(max_width),
        u64::from(max_height),
    );
    // Compare the two scale factors mw/w and mh/h without leaving integers.
    let (new_w, new_h) = if mw * h <= mh * w {
        (mw, (h * mw + w / 2) / w)
    } else {
        ((w * mh + h / 2) / h, mh)
    };
    // Both values are bounded by the inputs, so they fit in u32.
    (new_w.max(1) as u32, new_h.max(1) as u32)
}

/// The WebP encoder takes 8-bit samples only, and web images gain nothing from 16-bit.
fn to_8_bit(img: DynamicImage) -> DynamicImage {
    match img {
        DynamicImage::ImageLuma8(_)
        | DynamicImage::ImageLumaA8(_)
        | DynamicImage::ImageRgb8(_)
        | DynamicImage::ImageRgba8(_) => img,
        other if other.color().has_alpha() => DynamicImage::ImageRgba8(other.to_rgba8()),
        other if other.color().has_color() => DynamicImage::ImageRgb8(other.to_rgb8()),
        other => DynamicImage::ImageLuma8(other.to_luma8()),
    }
}

/// JPEG has no transparency. Dropping the alpha channel would reveal whatever colour hides
/// under transparent pixels (usually black), so they are blended onto white instead.
fn without_alpha(img: DynamicImage) -> DynamicImage {
    if !img.color().has_alpha() {
        return img;
    }
    let rgba = img.to_rgba8();
    let mut rgb = RgbImage::new(rgba.width(), rgba.height());
    for (src, dst) in rgba.pixels().zip(rgb.pixels_mut()) {
        let alpha = u32::from(src[3]);
        for channel in 0..3 {
            let blended = (u32::from(src[channel]) * alpha + 255 * (255 - alpha) + 127) / 255;
            dst[channel] = blended as u8;
        }
    }
    DynamicImage::ImageRgb8(rgb)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::gif::GifEncoder;
    use image::{Frame, Rgba, RgbaImage};

    fn gradient(width: u32, height: u32) -> RgbaImage {
        RgbaImage::from_fn(width, height, |x, y| {
            Rgba([(x * 255 / width) as u8, (y * 255 / height) as u8, 128, 255])
        })
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        encode(
            &DynamicImage::ImageRgba8(gradient(width, height)),
            ImageFormat::Png,
        )
    }

    fn encode(img: &DynamicImage, format: ImageFormat) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, format).unwrap();
        out.into_inner()
    }

    fn gif(frames: &[RgbaImage]) -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut encoder = GifEncoder::new(&mut out);
            for frame in frames {
                encoder.encode_frame(Frame::new(frame.clone())).unwrap();
            }
        }
        out
    }

    fn decode(bytes: &[u8]) -> DynamicImage {
        image::load_from_memory(bytes).unwrap()
    }

    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = u32::MAX;
        for &byte in bytes {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                crc = if crc & 1 == 1 {
                    (crc >> 1) ^ 0xEDB8_8320
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }

    /// A PNG whose header claims the given size, with correct checksums, and empty pixel data.
    fn png_claiming(width: u32, height: u32) -> Vec<u8> {
        let mut ihdr = b"IHDR".to_vec();
        ihdr.extend_from_slice(&width.to_be_bytes());
        ihdr.extend_from_slice(&height.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
        out.extend_from_slice(&13u32.to_be_bytes());
        out.extend_from_slice(&ihdr);
        out.extend_from_slice(&crc32(&ihdr).to_be_bytes());
        // The decoder reads up to the start of the pixel data before reporting a size.
        out.extend_from_slice(&0u32.to_be_bytes());
        out.extend_from_slice(b"IDAT");
        out.extend_from_slice(&crc32(b"IDAT").to_be_bytes());
        out
    }

    /// Inserts an EXIF block holding only the orientation tag right after the JPEG start marker.
    fn with_exif_orientation(jpeg: &[u8], orientation: u8) -> Vec<u8> {
        let mut exif = b"Exif\0\0II*\0\x08\0\0\0\x01\0".to_vec();
        exif.extend_from_slice(&[0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0]);
        exif.extend_from_slice(&[0, 0, 0, 0]);
        let mut out = jpeg[..2].to_vec();
        out.extend_from_slice(&[0xFF, 0xE1]);
        out.extend_from_slice(&((exif.len() + 2) as u16).to_be_bytes());
        out.extend_from_slice(&exif);
        out.extend_from_slice(&jpeg[2..]);
        out
    }

    #[test]
    fn info_reports_size_and_format() {
        let source = DynamicImage::ImageRgba8(gradient(40, 30));
        for (format, expected) in [
            (ImageFormat::Png, SourceFormat::Png),
            (ImageFormat::WebP, SourceFormat::WebP),
            (ImageFormat::Gif, SourceFormat::Gif),
        ] {
            let info = image_info(&encode(&source, format)).unwrap();
            assert_eq!(
                info,
                ImageInfo {
                    width: 40,
                    height: 30,
                    format: expected
                }
            );
        }
        let jpeg = encode(
            &DynamicImage::ImageRgb8(source.to_rgb8()),
            ImageFormat::Jpeg,
        );
        let info = image_info(&jpeg).unwrap();
        assert_eq!(
            info,
            ImageInfo {
                width: 40,
                height: 30,
                format: SourceFormat::Jpeg
            }
        );
    }

    #[test]
    fn resize_keeps_aspect_ratio() {
        let cases = [
            ((400, 200), (100, 100), (100, 50)),
            ((200, 400), (100, 100), (50, 100)),
            ((400, 200), (100, 10), (20, 10)),
            ((300, 300), (150, 1000), (150, 150)),
            ((1000, 3), (10, 10), (10, 1)),
            ((333, 100), (100, 100), (100, 30)),
        ];
        for ((w, h), (max_w, max_h), expected) in cases {
            let out = resize_image(&png(w, h), max_w, max_h, OutputFormat::Png, 80).unwrap();
            let info = image_info(&out).unwrap();
            assert_eq!(
                (info.width, info.height),
                expected,
                "{w}x{h} into {max_w}x{max_h}"
            );
        }
    }

    #[test]
    fn fit_never_exceeds_the_box_or_the_source() {
        for w in [1u32, 2, 3, 7, 100, 333, 4096, MAX_DIMENSION] {
            for h in [1u32, 2, 5, 99, 1000, MAX_DIMENSION] {
                for mw in [1u32, 2, 10, 500, u32::MAX] {
                    for mh in [1u32, 3, 64, 20_000, u32::MAX] {
                        let (nw, nh) = fit_within(w, h, mw, mh);
                        assert!(nw >= 1 && nh >= 1);
                        assert!(
                            nw <= mw && nh <= mh,
                            "{w}x{h} into {mw}x{mh} gave {nw}x{nh}"
                        );
                        assert!(nw <= w && nh <= h, "{w}x{h} into {mw}x{mh} gave {nw}x{nh}");
                        // One side touches the box unless the source already fitted.
                        assert!(nw == mw || nh == mh || (nw, nh) == (w, h));
                    }
                }
            }
        }
    }

    #[test]
    fn never_upscales() {
        let out = resize_image(&png(20, 10), 4000, 4000, OutputFormat::Png, 80).unwrap();
        let info = image_info(&out).unwrap();
        assert_eq!((info.width, info.height), (20, 10));
        // Same size and lossless, so the pixels are untouched.
        assert_eq!(decode(&out).to_rgba8(), gradient(20, 10));
    }

    #[test]
    fn round_trips_between_formats() {
        let source = DynamicImage::ImageRgba8(gradient(64, 48));
        let inputs = [
            encode(&source, ImageFormat::Png),
            encode(
                &DynamicImage::ImageRgb8(source.to_rgb8()),
                ImageFormat::Jpeg,
            ),
            encode(&source, ImageFormat::WebP),
            encode(&source, ImageFormat::Gif),
        ];
        let outputs = [
            (OutputFormat::Png, SourceFormat::Png),
            (OutputFormat::Jpeg, SourceFormat::Jpeg),
            (OutputFormat::WebP, SourceFormat::WebP),
        ];
        for input in &inputs {
            for (format, expected) in outputs {
                let out = resize_image(input, 32, 32, format, 85).unwrap();
                let info = image_info(&out).unwrap();
                assert_eq!(
                    info,
                    ImageInfo {
                        width: 32,
                        height: 24,
                        format: expected
                    }
                );
                // The gradient's corners keep roughly their colours through any codec pair.
                let pixels = decode(&out).to_rgb8();
                let top_left = pixels.get_pixel(1, 1);
                let bottom_right = pixels.get_pixel(30, 22);
                assert!(top_left[0] < 60 && top_left[1] < 60, "{top_left:?}");
                assert!(
                    bottom_right[0] > 190 && bottom_right[1] > 190,
                    "{bottom_right:?}"
                );
            }
        }
    }

    #[test]
    fn png_and_webp_output_is_lossless() {
        let source = gradient(31, 17);
        let input = encode(&DynamicImage::ImageRgba8(source.clone()), ImageFormat::Png);
        for format in [OutputFormat::Png, OutputFormat::WebP] {
            let out = resize_image(&input, 31, 17, format, 1).unwrap();
            assert_eq!(decode(&out).to_rgba8(), source);
        }
    }

    #[test]
    fn jpeg_quality_changes_size() {
        let noisy = RgbaImage::from_fn(96, 96, |x, y| {
            let v = (x
                .wrapping_mul(2_654_435_761)
                .wrapping_add(y.wrapping_mul(40_503))
                >> 7) as u8;
            Rgba([v, v.wrapping_mul(3), v.wrapping_mul(7), 255])
        });
        let input = encode(&DynamicImage::ImageRgba8(noisy), ImageFormat::Png);
        let low = resize_image(&input, 96, 96, OutputFormat::Jpeg, 10).unwrap();
        let high = resize_image(&input, 96, 96, OutputFormat::Jpeg, 95).unwrap();
        assert!(low.len() < high.len());
        // Out-of-range values are clamped instead of rejected.
        assert!(resize_image(&input, 96, 96, OutputFormat::Jpeg, 0).is_ok());
        assert!(resize_image(&input, 96, 96, OutputFormat::Jpeg, 255).is_ok());
    }

    #[test]
    fn transparent_pixels_become_white_in_jpeg() {
        let clear = RgbaImage::from_pixel(16, 16, Rgba([0, 0, 0, 0]));
        let input = encode(&DynamicImage::ImageRgba8(clear), ImageFormat::Png);
        let out = resize_image(&input, 16, 16, OutputFormat::Jpeg, 90).unwrap();
        let pixel = *decode(&out).to_rgb8().get_pixel(8, 8);
        assert!(pixel.0.iter().all(|&c| c > 245), "{pixel:?}");
    }

    #[test]
    fn transparency_survives_png_and_webp() {
        let half = RgbaImage::from_pixel(16, 16, Rgba([10, 200, 30, 0]));
        let input = encode(&DynamicImage::ImageRgba8(half), ImageFormat::Png);
        for format in [OutputFormat::Png, OutputFormat::WebP] {
            let out = resize_image(&input, 8, 8, format, 90).unwrap();
            assert_eq!(decode(&out).to_rgba8().get_pixel(4, 4)[3], 0);
        }
    }

    #[test]
    fn sixteen_bit_and_grayscale_sources_work() {
        let deep = DynamicImage::ImageRgba16(image::ImageBuffer::from_pixel(
            20,
            10,
            Rgba([65_535u16, 0, 0, 65_535]),
        ));
        let gray =
            DynamicImage::ImageLuma8(image::GrayImage::from_pixel(20, 10, image::Luma([77])));
        for source in [deep, gray] {
            let input = encode(&source, ImageFormat::Png);
            for format in [OutputFormat::Png, OutputFormat::Jpeg, OutputFormat::WebP] {
                let out = resize_image(&input, 10, 10, format, 80).unwrap();
                let info = image_info(&out).unwrap();
                assert_eq!((info.width, info.height), (10, 5));
            }
        }
    }

    #[test]
    fn animated_gif_gives_its_first_frame() {
        let red = RgbaImage::from_pixel(12, 12, Rgba([255, 0, 0, 255]));
        let blue = RgbaImage::from_pixel(12, 12, Rgba([0, 0, 255, 255]));
        let out = resize_image(&gif(&[red, blue]), 6, 6, OutputFormat::Png, 80).unwrap();
        let pixel = *decode(&out).to_rgba8().get_pixel(3, 3);
        assert_eq!(pixel, Rgba([255, 0, 0, 255]));
    }

    #[test]
    fn exif_rotation_is_applied() {
        // Stored 40 wide and 20 tall, left half dark and right half bright.
        let stored = RgbImage::from_fn(40, 20, |x, _| {
            if x < 20 {
                image::Rgb([0, 0, 0])
            } else {
                image::Rgb([255, 255, 255])
            }
        });
        let plain = encode(&DynamicImage::ImageRgb8(stored), ImageFormat::Jpeg);
        // Orientation 6: the viewer must turn the stored image a quarter turn clockwise.
        let rotated = with_exif_orientation(&plain, 6);

        let info = image_info(&rotated).unwrap();
        assert_eq!((info.width, info.height), (20, 40));

        let out = resize_image(&rotated, 10, 100, OutputFormat::Png, 80).unwrap();
        let pixels = decode(&out).to_rgb8();
        assert_eq!(pixels.dimensions(), (10, 20));
        // The stored left edge is now the top.
        assert!(pixels.get_pixel(5, 2)[0] < 40);
        assert!(pixels.get_pixel(5, 17)[0] > 215);
    }

    #[test]
    fn rejects_garbage() {
        let inputs: [&[u8]; 7] = [
            b"",
            b"\0",
            b"not an image at all",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
            b"\x89PNG\r\n\x1a\n",
            b"\xFF\xD8\xFF",
            b"GIF89a",
        ];
        for input in inputs {
            assert!(image_info(input).is_err(), "{input:?}");
            assert!(
                resize_image(input, 10, 10, OutputFormat::Png, 80).is_err(),
                "{input:?}"
            );
        }
        let noise: Vec<u8> = (0..4096u32)
            .map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8)
            .collect();
        assert!(resize_image(&noise, 10, 10, OutputFormat::Png, 80).is_err());
    }

    #[test]
    fn rejects_formats_outside_the_supported_set() {
        // A BMP header is recognized by the format sniffer but is not one of ours.
        let err = image_info(b"BM\x46\0\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0").unwrap_err();
        assert!(err.contains("unsupported"), "{err}");
    }

    #[test]
    fn rejects_zero_sized_boxes() {
        assert!(resize_image(&png(4, 4), 0, 10, OutputFormat::Png, 80).is_err());
        assert!(resize_image(&png(4, 4), 10, 0, OutputFormat::Png, 80).is_err());
    }

    #[test]
    fn rejects_oversized_dimensions() {
        let cases = [
            (MAX_DIMENSION + 1, 1),
            (1, MAX_DIMENSION + 1),
            (60_000, 60_000),
            (u32::MAX / 2, u32::MAX / 2),
            // Each side is allowed but the total is not.
            (MAX_DIMENSION, MAX_DIMENSION),
            (10_000, 6_000),
        ];
        for (width, height) in cases {
            let bomb = png_claiming(width, height);
            assert!(image_info(&bomb).is_err(), "{width}x{height}");
            assert!(resize_image(&bomb, 100, 100, OutputFormat::Png, 80).is_err());
        }
        // The same hand-built header is accepted when the claimed size is within limits,
        // which shows the rejections above come from the limits and not from the header.
        let info = image_info(&png_claiming(8_000, 6_000)).unwrap();
        assert_eq!((info.width, info.height), (8_000, 6_000));
        // It has no pixel data, so decoding still fails cleanly.
        assert!(resize_image(&png_claiming(8_000, 6_000), 10, 10, OutputFormat::Png, 80).is_err());
    }

    /// Cuts and corrupts valid files in many places: every result must be Ok or Err, never a panic.
    #[test]
    fn damaged_files_never_panic() {
        let source = DynamicImage::ImageRgba8(gradient(24, 18));
        let files = [
            encode(&source, ImageFormat::Png),
            encode(
                &DynamicImage::ImageRgb8(source.to_rgb8()),
                ImageFormat::Jpeg,
            ),
            encode(&source, ImageFormat::WebP),
            encode(&source, ImageFormat::Gif),
        ];
        for file in &files {
            for cut in 0..file.len() {
                let _ = image_info(&file[..cut]);
                let _ = resize_image(&file[..cut], 8, 8, OutputFormat::Png, 80);
            }
            for position in 0..file.len() {
                let mut damaged = file.clone();
                damaged[position] ^= 0xFF;
                let _ = image_info(&damaged);
                let _ = resize_image(&damaged, 8, 8, OutputFormat::WebP, 80);
                damaged[position] = 0;
                let _ = resize_image(&damaged, 8, 8, OutputFormat::Jpeg, 80);
            }
        }
    }

    #[test]
    fn output_format_names_parse() {
        assert_eq!("png".parse::<OutputFormat>(), Ok(OutputFormat::Png));
        assert_eq!("jpeg".parse::<OutputFormat>(), Ok(OutputFormat::Jpeg));
        assert_eq!("webp".parse::<OutputFormat>(), Ok(OutputFormat::WebP));
        assert!("gif".parse::<OutputFormat>().is_err());
    }
}
