//! TIFF to PNG, for screenshots pasted in WKWebView.

use std::io::Cursor;

use tiff::ColorType;
use tiff::decoder::{Decoder, DecodingResult, Limits};

/// Large enough for a 6K RGBA screenshot, small enough to refuse decompression bombs.
const MAX_DECODED_BYTES: usize = 160 * 1024 * 1024;

pub(crate) fn to_png(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut limits = Limits::default();
    limits.decoding_buffer_size = MAX_DECODED_BYTES;
    let mut decoder = Decoder::new(Cursor::new(bytes))
        .map_err(|e| e.to_string())?
        .with_limits(limits);
    let (width, height) = decoder.dimensions().map_err(|e| e.to_string())?;
    let color = match decoder.colortype().map_err(|e| e.to_string())? {
        ColorType::Gray(_) => png::ColorType::Grayscale,
        ColorType::GrayA(_) => png::ColorType::GrayscaleAlpha,
        ColorType::RGB(_) => png::ColorType::Rgb,
        ColorType::RGBA(_) => png::ColorType::Rgba,
        other => return Err(format!("{other:?} pixels are not supported")),
    };
    let (depth, data) = match decoder.read_image().map_err(|e| e.to_string())? {
        DecodingResult::U8(data) => (png::BitDepth::Eight, data),
        DecodingResult::U16(data) => (
            png::BitDepth::Sixteen,
            data.iter()
                .flat_map(|sample| sample.to_be_bytes())
                .collect(),
        ),
        _ => return Err("only 8 and 16 bit samples are supported".to_owned()),
    };
    let mut png_bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut png_bytes, width, height);
    encoder.set_color(color);
    encoder.set_depth(depth);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(&data).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(png_bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 2x1 RGB TIFF, uncompressed, little-endian: a red and a blue pixel.
    fn tiny_tiff() -> Vec<u8> {
        let mut bytes = b"II*\0".to_vec();
        bytes.extend(8u32.to_le_bytes());
        let entries: [(u16, u16, u32, u32); 9] = [
            (256, 3, 1, 2),   // width
            (257, 3, 1, 1),   // height
            (258, 3, 1, 8),   // bits per sample (same for all samples)
            (259, 3, 1, 1),   // no compression
            (262, 3, 1, 2),   // RGB
            (273, 4, 1, 122), // strip offset
            (277, 3, 1, 3),   // samples per pixel
            (278, 3, 1, 1),   // rows per strip
            (279, 4, 1, 6),   // strip byte count
        ];
        bytes.extend((entries.len() as u16).to_le_bytes());
        for (tag, kind, count, value) in entries {
            bytes.extend(tag.to_le_bytes());
            bytes.extend(kind.to_le_bytes());
            bytes.extend(count.to_le_bytes());
            bytes.extend(value.to_le_bytes());
        }
        bytes.extend(0u32.to_le_bytes());
        assert_eq!(bytes.len(), 122);
        bytes.extend([255, 0, 0, 0, 0, 255]);
        bytes
    }

    #[test]
    fn converts_rgb_tiff_to_an_equivalent_png() {
        let png_bytes = to_png(&tiny_tiff()).expect("conversion");
        let decoder = png::Decoder::new(Cursor::new(png_bytes));
        let mut reader = decoder.read_info().expect("png header");
        let mut pixels = vec![0; reader.output_buffer_size().expect("size")];
        let info = reader.next_frame(&mut pixels).expect("png data");
        assert_eq!((info.width, info.height), (2, 1));
        assert_eq!(info.color_type, png::ColorType::Rgb);
        assert_eq!(&pixels[..info.buffer_size()], &[255, 0, 0, 0, 0, 255]);
    }

    #[test]
    fn rejects_truncated_input() {
        assert!(to_png(b"II*\0\x08\0\0\0").is_err());
    }
}
