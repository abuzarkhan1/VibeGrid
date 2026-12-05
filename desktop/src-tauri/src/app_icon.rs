//! The Dock and taskbar artwork picked in Appearance settings.

/// The original icon; macOS restores the bundle icon instead of a bitmap.
pub(crate) const MIDNIGHT: &str = "midnight";

pub(crate) const VARIANTS: [(&str, &[u8]); 3] = [
    (
        MIDNIGHT,
        include_bytes!("../../public/app-icons/midnight.png"),
    ),
    ("frost", include_bytes!("../../public/app-icons/frost.png")),
    ("mono", include_bytes!("../../public/app-icons/mono.png")),
];

fn artwork(icon: &str) -> Option<&'static [u8]> {
    VARIANTS
        .iter()
        .find(|(name, _)| *name == icon)
        .map(|(_, bytes)| *bytes)
}

#[tauri::command]
pub fn app_icon_set(
    app: tauri::AppHandle,
    window: tauri::Window,
    icon: String,
) -> Result<(), String> {
    let bytes = artwork(&icon).ok_or_else(|| format!("Unknown app icon: {icon}"))?;
    #[cfg(target_os = "macos")]
    {
        let _ = window;
        app.run_on_main_thread(move || apply_macos(&icon, bytes))
            .map_err(|error| error.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        window
            .set_icon(decode_rgba(bytes)?)
            .map_err(|error| error.to_string())
    }
}

#[cfg(target_os = "macos")]
fn apply_macos(icon: &str, bytes: &'static [u8]) {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    if icon == MIDNIGHT {
        // Icon Services composes the bundle icon, including its plate and
        // padding, so clearing the override keeps the best rendering.
        unsafe { app.setApplicationIconImage(None) };
    } else {
        let data = NSData::with_bytes(bytes);
        let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) else {
            return;
        };
        unsafe { app.setApplicationIconImage(Some(&image)) };
    }
    app.dockTile().display();
}

#[cfg(not(target_os = "macos"))]
fn decode_rgba(bytes: &[u8]) -> Result<tauri::image::Image<'static>, String> {
    let mut reader = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .map_err(|error| error.to_string())?;
    let mut buffer = vec![0; reader.output_buffer_size().ok_or("App icon is too large")?];
    let frame = reader
        .next_frame(&mut buffer)
        .map_err(|error| error.to_string())?;
    let pixels = match frame.color_type {
        png::ColorType::Rgba => buffer[..frame.buffer_size()].to_vec(),
        png::ColorType::Rgb => buffer[..frame.buffer_size()]
            .chunks_exact(3)
            .flat_map(|pixel| [pixel[0], pixel[1], pixel[2], 255])
            .collect(),
        _ => return Err("Unsupported app icon format".into()),
    };
    Ok(tauri::image::Image::new_owned(
        pixels,
        frame.width,
        frame.height,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_variant_ships_square_rgba_artwork() {
        for (name, bytes) in VARIANTS {
            let mut reader = png::Decoder::new(std::io::Cursor::new(bytes))
                .read_info()
                .unwrap();
            let mut buffer = vec![0; reader.output_buffer_size().unwrap()];
            let frame = reader.next_frame(&mut buffer).unwrap();
            assert_eq!(frame.color_type, png::ColorType::Rgba, "{name}");
            assert_eq!(frame.width, 512, "{name}");
            assert_eq!(frame.height, 512, "{name}");
        }
    }

    #[test]
    fn unknown_artwork_is_refused() {
        assert!(artwork("beta").is_none());
        assert_eq!(artwork(MIDNIGHT), Some(VARIANTS[0].1));
    }
}
