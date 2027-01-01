use std::collections::HashMap;

use serde::Serialize;
use url::Url;

use super::auth::random_id;
use super::protocol::Failure;

pub const IMAGE_LIMIT: usize = 1024 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Approved {
    pub id: String,
    #[serde(skip)]
    pub pane: String,
    pub project: String,
    pub origin: String,
}

pub trait Capture: Send + Sync {
    fn url(&self, pane: &str) -> Option<String>;
    fn png(&self, pane: &str) -> Result<Vec<u8>, String>;
}

#[derive(Default)]
pub struct Previews(HashMap<String, Approved>);

pub fn local_origin(raw: &str) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    let host = url.host_str()?.trim_matches(['[', ']']);
    let local = matches!(host, "localhost" | "127.0.0.1" | "::1") || host.ends_with(".localhost");
    let port = url.port()?;
    (local && port >= 1024).then(|| url.origin().ascii_serialization())
}

impl Previews {
    pub fn approve(&mut self, project: &str, pane: &str, url: &str) -> Result<Approved, String> {
        let origin = local_origin(url)
            .ok_or_else(|| "Only a local development server can be previewed.".to_string())?;
        self.0
            .retain(|_, entry| entry.pane != pane || entry.project != project);
        let approved = Approved {
            id: random_id(12),
            pane: pane.into(),
            project: project.into(),
            origin,
        };
        self.0.insert(approved.id.clone(), approved.clone());
        Ok(approved)
    }

    pub fn list(&self, allowed: impl Fn(&str) -> bool) -> Vec<Approved> {
        let mut found: Vec<Approved> = self
            .0
            .values()
            .filter(|entry| allowed(&entry.project))
            .cloned()
            .collect();
        found.sort_by(|a, b| a.origin.cmp(&b.origin));
        found
    }

    pub fn get(&self, id: &str) -> Option<Approved> {
        self.0.get(id).cloned()
    }

    pub fn remove(&mut self, id: &str) {
        self.0.remove(id);
    }

    pub fn clear(&mut self) {
        self.0.clear();
    }
}

pub fn capture(source: &dyn Capture, approved: &Approved) -> Result<Vec<u8>, Failure> {
    const MOVED: Failure = Failure::new(409, "preview_moved");
    let matches = || {
        source
            .url(&approved.pane)
            .and_then(|url| local_origin(&url))
            .is_some_and(|origin| origin == approved.origin)
    };
    if !matches() {
        return Err(MOVED);
    }
    let image = source
        .png(&approved.pane)
        .map_err(|_| Failure::new(503, "preview_unavailable"))?;
    if !matches() {
        return Err(MOVED);
    }
    bounded(image)
}

fn bounded(mut image: Vec<u8>) -> Result<Vec<u8>, Failure> {
    for _ in 0..5 {
        if image.len() <= IMAGE_LIMIT {
            return Ok(image);
        }
        image = half(&image).ok_or(Failure::TOO_LARGE)?;
    }
    Err(Failure::TOO_LARGE)
}

fn half(image: &[u8]) -> Option<Vec<u8>> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(image));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    let mut pixels = vec![0; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut pixels).ok()?;
    let channels = info.color_type.samples();
    let (width, height) = (info.width as usize, info.height as usize);
    let (small_width, small_height) = (width / 2, height / 2);
    if small_width == 0 || small_height == 0 {
        return None;
    }
    let mut out = Vec::with_capacity(small_width * small_height * channels);
    for y in 0..small_height {
        for x in 0..small_width {
            for channel in 0..channels {
                let at = |dx: usize, dy: usize| {
                    u16::from(pixels[((y * 2 + dy) * width + x * 2 + dx) * channels + channel])
                };
                out.push(((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4) as u8);
            }
        }
    }
    let mut encoded = Vec::new();
    let mut encoder = png::Encoder::new(&mut encoded, small_width as u32, small_height as u32);
    encoder.set_color(info.color_type);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&out))
        .ok()?;
    Some(encoded)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct Fake(Mutex<Vec<&'static str>>);

    impl Capture for Fake {
        fn url(&self, _: &str) -> Option<String> {
            let mut urls = self.0.lock().unwrap();
            Some(if urls.len() > 1 {
                urls.remove(0).to_string()
            } else {
                urls[0].to_string()
            })
        }
        fn png(&self, _: &str) -> Result<Vec<u8>, String> {
            Ok(vec![1])
        }
    }

    #[test]
    fn only_local_development_origins_can_be_approved() {
        for url in [
            "https://example.com",
            "http://192.168.1.1:8080/admin",
            "http://localhost/",
            "http://localhost:80/",
            "file:///etc/passwd",
            "http://user:pw@localhost:3000",
            "http://localhost.evil.com:3000",
        ] {
            assert!(local_origin(url).is_none(), "{url}");
        }
        assert_eq!(
            local_origin("http://localhost:3000/cart?x=1").as_deref(),
            Some("http://localhost:3000")
        );
    }

    #[test]
    fn leaving_the_approved_origin_stops_the_capture() {
        let mut previews = Previews::default();
        let approved = previews
            .approve("p", "pane", "http://localhost:3000/a")
            .unwrap();
        let stays = Fake(Mutex::new(vec!["http://localhost:3000/b"]));
        assert!(capture(&stays, &approved).is_ok());
        for urls in [
            vec!["http://localhost:4000/"],
            vec!["http://localhost:3000/", "https://bank.example/"],
        ] {
            let moved = capture(&Fake(Mutex::new(urls)), &approved);
            assert_eq!(moved.unwrap_err().code, "preview_moved");
        }
        assert!(previews.list(|project| project == "other").is_empty());
        previews.clear();
        assert!(previews.get(&approved.id).is_none());
    }

    #[test]
    fn a_large_capture_is_reduced_below_the_limit() {
        let (width, height) = (900u32, 900u32);
        let mut state = 7u32;
        let pixels: Vec<u8> = (0..width * height * 4)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (state >> 24) as u8
            })
            .collect();
        let mut image = Vec::new();
        let mut encoder = png::Encoder::new(&mut image, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(&pixels)
            .unwrap();
        assert!(image.len() > IMAGE_LIMIT);
        assert!(bounded(image).unwrap().len() <= IMAGE_LIMIT);
    }
}
