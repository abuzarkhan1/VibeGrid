use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;

use serde_json::{json, Value};

use super::auth::{random_id, sha256_hex};
use super::protocol::{Failure, FinishUpload, OpenUpload};

pub const PART: usize = 256 * 1024;
pub const TURN_BYTES: u64 = 20 * 1024 * 1024;
pub const SLOT_TTL_MS: i64 = 15 * 60 * 1000;
const PIXELS: u64 = 50_000_000;
const OPEN_SLOTS: usize = 2;

struct Slot {
    device: String,
    project: String,
    name: String,
    mime: String,
    size: u64,
    parts: usize,
    received: BTreeSet<usize>,
    path: PathBuf,
    expires: i64,
    finished: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Resource {
    pub name: String,
    pub mime: String,
    pub size: u64,
    pub path: PathBuf,
}

pub struct Uploads {
    root: PathBuf,
    slots: HashMap<String, Slot>,
}

pub fn file_name(name: &str) -> String {
    let leaf = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = leaf
        .chars()
        .filter(|c| !c.is_control() && !"<>:\"|?*".contains(*c))
        .take(120)
        .collect();
    let cleaned = cleaned.trim_matches([' ', '.']).to_string();
    if cleaned.is_empty() {
        "attachment".into()
    } else {
        cleaned
    }
}

fn dimensions(bytes: &[u8]) -> Option<(u64, u64)> {
    let be16 = |at: usize| {
        Some(u64::from(u16::from_be_bytes(
            bytes.get(at..at + 2)?.try_into().ok()?,
        )))
    };
    let be32 = |at: usize| {
        Some(u64::from(u32::from_be_bytes(
            bytes.get(at..at + 4)?.try_into().ok()?,
        )))
    };
    let le16 = |at: usize| {
        Some(u64::from(u16::from_le_bytes(
            bytes.get(at..at + 2)?.try_into().ok()?,
        )))
    };
    let le24 = |at: usize| {
        let part = bytes.get(at..at + 3)?;
        Some(u64::from(part[0]) | u64::from(part[1]) << 8 | u64::from(part[2]) << 16)
    };
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some((be32(16)?, be32(20)?));
    }
    if bytes.starts_with(b"GIF8") {
        return Some((le16(6)?, le16(8)?));
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return match bytes.get(12..16)? {
            b"VP8 " => Some((le16(26)? & 0x3fff, le16(28)? & 0x3fff)),
            b"VP8X" => Some((le24(24)? + 1, le24(27)? + 1)),
            b"VP8L" => {
                let packed = u32::from_le_bytes(bytes.get(21..25)?.try_into().ok()?);
                Some((
                    u64::from(packed & 0x3fff) + 1,
                    u64::from(packed >> 14 & 0x3fff) + 1,
                ))
            }
            _ => None,
        };
    }
    if bytes.starts_with(&[0xff, 0xd8]) {
        let mut at = 2;
        while bytes.get(at) == Some(&0xff) {
            let marker = *bytes.get(at + 1)?;
            if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
                return Some((be16(at + 7)?, be16(at + 5)?));
            }
            at += 2 + be16(at + 2)? as usize;
        }
    }
    None
}

fn matches_type(mime: &str, bytes: &[u8]) -> bool {
    let sized =
        || dimensions(bytes).is_some_and(|(w, h)| w > 0 && h > 0 && w.saturating_mul(h) <= PIXELS);
    match mime {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n") && sized(),
        "image/jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]) && sized(),
        "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") && sized(),
        "image/gif" => bytes.starts_with(b"GIF8") && sized(),
        "application/pdf" => bytes.starts_with(b"%PDF-"),
        "audio/mp4" | "audio/aac" => {
            bytes.get(4..8) == Some(b"ftyp")
                || matches!(bytes, [0xff, second, ..] if second & 0xf6 == 0xf0)
        }
        "application/json" => std::str::from_utf8(bytes).is_ok() && !bytes.contains(&0),
        text if text.starts_with("text/") => {
            std::str::from_utf8(bytes).is_ok() && !bytes.contains(&0) && !bytes.starts_with(b"#!")
        }
        _ => false,
    }
}

fn allowed(mime: &str) -> bool {
    mime.starts_with("text/")
        || matches!(
            mime,
            "image/png"
                | "image/jpeg"
                | "image/webp"
                | "image/gif"
                | "application/pdf"
                | "application/json"
                | "audio/mp4"
                | "audio/aac"
        )
}

impl Uploads {
    pub fn new(root: PathBuf) -> Self {
        let _ = std::fs::remove_dir_all(&root);
        Self {
            root,
            slots: HashMap::new(),
        }
    }

    pub fn open(&mut self, device: &str, request: OpenUpload, now: i64) -> Result<Value, Failure> {
        self.prune(now);
        request.validate()?;
        if !allowed(&request.mime_type) {
            return Err(Failure::new(415, "unsupported_type"));
        }
        let open = self
            .slots
            .values()
            .filter(|slot| slot.device == device && !slot.finished)
            .count();
        if open >= OPEN_SLOTS {
            return Err(Failure::new(429, "too_many_transfers").retry(2000));
        }
        std::fs::create_dir_all(&self.root).map_err(|_| Failure::new(507, "storage_full"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.root, std::fs::Permissions::from_mode(0o700));
        }
        let id = random_id(18);
        let path = self.root.join(&id);
        std::fs::File::create_new(&path)
            .and_then(|file| file.set_len(request.size))
            .map_err(|_| Failure::new(507, "storage_full"))?;
        let parts = (request.size as usize).div_ceil(PART);
        self.slots.insert(
            id.clone(),
            Slot {
                device: device.into(),
                project: request.project_id,
                name: file_name(&request.name),
                mime: request.mime_type,
                size: request.size,
                parts,
                received: BTreeSet::new(),
                path,
                expires: now + SLOT_TTL_MS,
                finished: false,
            },
        );
        Ok(
            json!({"uploadId": id, "partSize": PART, "parts": parts, "expiresAt": now + SLOT_TTL_MS}),
        )
    }

    fn slot(&mut self, device: &str, id: &str, now: i64) -> Result<&mut Slot, Failure> {
        self.slots
            .get_mut(id)
            .filter(|slot| slot.device == device && slot.expires > now)
            .ok_or(Failure::MISSING)
    }

    pub fn project(&self, device: &str, id: &str) -> Option<String> {
        self.slots
            .get(id)
            .filter(|slot| slot.device == device)
            .map(|slot| slot.project.clone())
    }

    pub fn part(
        &mut self,
        device: &str,
        id: &str,
        index: usize,
        digest: &str,
        bytes: &[u8],
        now: i64,
    ) -> Result<Value, Failure> {
        use std::io::{Seek, SeekFrom, Write};
        let slot = self.slot(device, id, now)?;
        if slot.finished {
            return Err(Failure::new(409, "already_finished"));
        }
        if index >= slot.parts {
            return Err(Failure::INVALID);
        }
        let expected = if index + 1 == slot.parts {
            slot.size as usize - index * PART
        } else {
            PART
        };
        if bytes.len() != expected {
            return Err(Failure::INVALID);
        }
        if sha256_hex(bytes) != digest {
            return Err(Failure::new(422, "digest_mismatch"));
        }
        std::fs::OpenOptions::new()
            .write(true)
            .open(&slot.path)
            .and_then(|mut file| {
                file.seek(SeekFrom::Start((index * PART) as u64))?;
                file.write_all(bytes)
            })
            .map_err(|_| Failure::new(507, "storage_full"))?;
        slot.received.insert(index);
        Ok(json!({"received": slot.received}))
    }

    pub fn finish(
        &mut self,
        device: &str,
        id: &str,
        request: &FinishUpload,
        now: i64,
    ) -> Result<Value, Failure> {
        request.validate()?;
        let slot = self.slot(device, id, now)?;
        if slot.received.len() != slot.parts {
            return Err(Failure::new(409, "missing_part"));
        }
        let bytes = std::fs::read(&slot.path).map_err(|_| Failure::MISSING)?;
        if sha256_hex(&bytes) != request.sha256 {
            return Err(Failure::new(422, "digest_mismatch"));
        }
        if !matches_type(&slot.mime, &bytes) {
            self.remove(id);
            return Err(Failure::new(415, "type_mismatch"));
        }
        slot.finished = true;
        Ok(json!({
            "resourceId": id, "name": slot.name, "mimeType": slot.mime, "size": slot.size,
        }))
    }

    pub fn cancel(&mut self, device: &str, id: &str) -> Result<(), Failure> {
        self.project(device, id).ok_or(Failure::MISSING)?;
        self.remove(id);
        Ok(())
    }

    fn remove(&mut self, id: &str) {
        if let Some(slot) = self.slots.remove(id) {
            let _ = std::fs::remove_file(slot.path);
        }
    }

    pub fn resolve(
        &mut self,
        device: &str,
        project: &str,
        ids: &[String],
        now: i64,
    ) -> Result<Vec<Resource>, Failure> {
        let mut out = Vec::new();
        for id in ids {
            let slot = self.slot(device, id, now)?;
            if slot.project != project || !slot.finished {
                return Err(Failure::new(409, "resource_unavailable"));
            }
            out.push(Resource {
                name: slot.name.clone(),
                mime: slot.mime.clone(),
                size: slot.size,
                path: slot.path.clone(),
            });
        }
        if out.iter().map(|resource| resource.size).sum::<u64>() > TURN_BYTES {
            return Err(Failure::TOO_LARGE);
        }
        Ok(out)
    }

    pub fn prune(&mut self, now: i64) {
        self.drop_where(|slot| slot.expires <= now);
    }

    pub fn drop_device(&mut self, device: &str) {
        self.drop_where(|slot| slot.device == device);
    }

    pub fn clear(&mut self) {
        self.drop_where(|_| true);
    }

    fn drop_where(&mut self, gone: impl Fn(&Slot) -> bool) {
        let ids: Vec<String> = self
            .slots
            .iter()
            .filter(|(_, slot)| gone(slot))
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            self.remove(&id);
        }
    }

    #[cfg(test)]
    fn files(&self) -> usize {
        std::fs::read_dir(&self.root).map_or(0, |entries| entries.count())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(height.to_be_bytes());
        bytes.extend([8, 6, 0, 0, 0]);
        bytes
    }

    fn uploads() -> (tempfile::TempDir, Uploads) {
        let dir = tempfile::tempdir().unwrap();
        let uploads = Uploads::new(dir.path().join("mobile"));
        (dir, uploads)
    }

    fn open(uploads: &mut Uploads, name: &str, mime: &str, size: usize) -> String {
        let request = OpenUpload {
            project_id: "p".into(),
            name: name.into(),
            mime_type: mime.into(),
            size: size as u64,
        };
        uploads.open("d", request, 0).unwrap()["uploadId"]
            .as_str()
            .unwrap()
            .into()
    }

    fn done(bytes: &[u8]) -> FinishUpload {
        FinishUpload {
            sha256: sha256_hex(bytes),
        }
    }

    #[test]
    fn parts_are_idempotent_and_a_missing_one_blocks_finish() {
        let (_dir, mut uploads) = uploads();
        let bytes = vec![b'a'; PART + 10];
        let id = open(&mut uploads, "notes.txt", "text/plain", bytes.len());
        let first = &bytes[..PART];
        for _ in 0..2 {
            uploads
                .part("d", &id, 0, &sha256_hex(first), first, 1)
                .unwrap();
        }
        assert_eq!(
            uploads.finish("d", &id, &done(&bytes), 1).unwrap_err().code,
            "missing_part"
        );
        let last = &bytes[PART..];
        uploads
            .part("d", &id, 1, &sha256_hex(last), last, 1)
            .unwrap();
        let resource = uploads.finish("d", &id, &done(&bytes), 1).unwrap();
        assert_eq!(
            uploads.finish("d", &id, &done(&bytes), 1).unwrap(),
            resource
        );
        assert_eq!(
            uploads.resolve("d", "p", &[id], 1).unwrap()[0].size,
            bytes.len() as u64
        );
    }

    #[test]
    fn a_disguised_or_oversized_image_is_refused() {
        let (_dir, mut uploads) = uploads();
        for bytes in [b"MZ-not-an-image-at-all".to_vec(), png(60_000, 60_000)] {
            let id = open(&mut uploads, "a.png", "image/png", bytes.len());
            uploads
                .part("d", &id, 0, &sha256_hex(&bytes), &bytes, 1)
                .unwrap();
            assert_eq!(
                uploads.finish("d", &id, &done(&bytes), 1).unwrap_err().code,
                "type_mismatch"
            );
        }
        assert_eq!(uploads.files(), 0);
        let bytes = png(800, 600);
        let id = open(&mut uploads, "a.png", "image/png", bytes.len());
        uploads
            .part("d", &id, 0, &sha256_hex(&bytes), &bytes, 1)
            .unwrap();
        assert!(uploads.finish("d", &id, &done(&bytes), 1).is_ok());
        let archive = OpenUpload {
            project_id: "p".into(),
            name: "a.zip".into(),
            mime_type: "application/zip".into(),
            size: 4,
        };
        assert_eq!(
            uploads.open("d", archive, 1).unwrap_err().code,
            "unsupported_type"
        );
    }

    #[test]
    fn another_device_revocation_and_expiry_all_lose_the_file() {
        let (_dir, mut uploads) = uploads();
        let id = open(&mut uploads, "a.txt", "text/plain", 3);
        assert!(uploads
            .part("other", &id, 0, &sha256_hex(b"abc"), b"abc", 1)
            .is_err());
        assert!(uploads
            .resolve("d", "p", std::slice::from_ref(&id), 1)
            .is_err());
        uploads.drop_device("d");
        assert!(uploads
            .part("d", &id, 0, &sha256_hex(b"abc"), b"abc", 1)
            .is_err());
        assert_eq!(uploads.files(), 0);
        open(&mut uploads, "a.txt", "text/plain", 3);
        uploads.prune(SLOT_TTL_MS);
        assert_eq!(uploads.files(), 0);
    }

    #[test]
    fn names_never_become_paths() {
        assert_eq!(file_name("../../etc/passwd"), "passwd");
        assert_eq!(file_name("a\0b\n.txt"), "ab.txt");
        assert_eq!(file_name("..\\..\\x.png"), "x.png");
        assert_eq!(file_name("..."), "attachment");
    }
}
