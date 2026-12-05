//! The vault document: exact-origin login records, sealed as one AES-GCM
//! blob so no username or password ever appears in the file.

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use super::crypto::{self, DATA_AAD, IV_LEN, KEY_LEN, TAG_LEN};

pub const VAULT_MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginRecord {
    pub id: String,
    pub origin: String,
    pub username: String,
    pub password: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct VaultData {
    #[serde(default)]
    pub records: Vec<LoginRecord>,
}

#[derive(Serialize, Deserialize)]
struct VaultFile {
    version: u8,
    iv: String,
    tag: String,
    data: String,
}

/// The one spelling a site is stored and compared under: scheme, host, and a
/// non-default port. Anything that is not a plain web page is refused.
pub fn normalize_origin(value: &str) -> Result<String, String> {
    let url = url::Url::parse(value.trim())
        .map_err(|_| "Enter a web address to save a login.".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Saved logins belong to http and https sites.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Saved logins belong to a site, not a link with a sign-in inside it.".into());
    }
    Ok(url.origin().ascii_serialization())
}

pub fn seal_vault(data: &VaultData, key: &[u8; KEY_LEN]) -> Result<String, String> {
    let plaintext = Zeroizing::new(
        serde_json::to_vec(data).map_err(|_| "Vault data could not be written.".to_string())?,
    );
    let sealed = crypto::seal(key, DATA_AAD, &plaintext)?;
    let file = VaultFile {
        version: 1,
        iv: crypto::encode_b64(&sealed.iv),
        tag: crypto::encode_b64(&sealed.tag),
        data: crypto::encode_b64(&sealed.data),
    };
    let mut text =
        serde_json::to_string(&file).map_err(|_| "Vault data could not be written.".to_string())?;
    text.push('\n');
    Ok(text)
}

pub fn open_vault(text: &str, key: &[u8; KEY_LEN]) -> Result<VaultData, String> {
    let file: VaultFile =
        serde_json::from_str(text).map_err(|_| "Vault data could not be read.".to_string())?;
    if file.version != 1 {
        return Err("This vault was written by a newer version of VibeGrid.".into());
    }
    let iv: [u8; IV_LEN] = crypto::decode_b64(&file.iv, IV_LEN)?
        .try_into()
        .map_err(|_| "Vault data could not be read.".to_string())?;
    let tag: [u8; TAG_LEN] = crypto::decode_b64(&file.tag, TAG_LEN)?
        .try_into()
        .map_err(|_| "Vault data could not be read.".to_string())?;
    let data = crypto::decode_b64_bytes(&file.data)?;
    let plaintext = Zeroizing::new(crypto::open(
        key,
        DATA_AAD,
        &crypto::Sealed { iv, tag, data },
    )?);
    serde_json::from_slice(&plaintext).map_err(|_| "Vault data could not be read.".to_string())
}

pub fn upsert(
    data: &mut VaultData,
    origin: &str,
    username: &str,
    password: &str,
    label: Option<String>,
    now: i64,
) -> Result<LoginRecord, String> {
    let origin = normalize_origin(origin)?;
    let username = username.trim();
    if username.is_empty() {
        return Err("Enter a username.".into());
    }
    if password.is_empty() {
        return Err("Enter a password.".into());
    }
    let label = label
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());

    if let Some(existing) = data
        .records
        .iter_mut()
        .find(|record| record.origin == origin && record.username == username)
    {
        existing.password = password.to_string();
        existing.label = label;
        existing.updated_at = now;
        return Ok(existing.clone());
    }

    let record = LoginRecord {
        id: uuid::Uuid::new_v4().to_string(),
        origin,
        username: username.to_string(),
        password: password.to_string(),
        label,
        created_at: now,
        updated_at: now,
    };
    data.records.push(record.clone());
    Ok(record)
}

pub fn login_for_fill<'a>(
    data: &'a VaultData,
    id: &str,
    page_origin: &str,
) -> Result<&'a LoginRecord, String> {
    let page = normalize_origin(page_origin)?;
    let record = data
        .records
        .iter()
        .find(|record| record.id == id)
        .ok_or("That saved login is gone.")?;
    if record.origin != page {
        return Err("This saved login belongs to another site.".into());
    }
    Ok(record)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_key() -> [u8; KEY_LEN] {
        crypto::random_bytes::<KEY_LEN>()
    }

    #[test]
    fn origins_reduce_to_scheme_host_and_non_default_port() {
        assert_eq!(
            normalize_origin("https://example.com/path?q=1#x").unwrap(),
            "https://example.com"
        );
        assert_eq!(
            normalize_origin("https://EXAMPLE.com:443/").unwrap(),
            "https://example.com"
        );
        assert_eq!(
            normalize_origin("http://example.com:8080/login").unwrap(),
            "http://example.com:8080"
        );
        assert_eq!(
            normalize_origin("https://example.com:8443").unwrap(),
            "https://example.com:8443"
        );
    }

    #[test]
    fn origins_refuse_non_web_and_credentialed_urls() {
        assert!(normalize_origin("file:///etc/passwd").is_err());
        assert!(normalize_origin("javascript:alert(1)").is_err());
        assert!(normalize_origin("mailto:a@b.c").is_err());
        assert!(normalize_origin("https://user:pw@example.com").is_err());
        assert!(normalize_origin("not a url").is_err());
        assert!(normalize_origin("").is_err());
    }

    #[test]
    fn sealed_vaults_round_trip_without_plaintext() {
        let key = new_key();
        let data = VaultData {
            records: vec![LoginRecord {
                id: "id-1".into(),
                origin: "https://example.com".into(),
                username: "ada".into(),
                password: "correct horse battery".into(),
                label: Some("Work".into()),
                created_at: 1,
                updated_at: 2,
            }],
        };
        let text = seal_vault(&data, &key).unwrap();
        assert!(!text.contains("correct horse battery"));
        assert!(!text.contains("\"records\""));
        assert_eq!(open_vault(&text, &key).unwrap(), data);
        assert!(open_vault(&text, &new_key()).is_err());
    }

    #[test]
    fn malformed_or_future_vault_files_are_refused() {
        let key = new_key();
        assert!(open_vault("{}", &key).is_err());
        assert!(open_vault("nonsense", &key).is_err());

        let mut file: serde_json::Value =
            serde_json::from_str(&seal_vault(&VaultData::default(), &key).unwrap()).unwrap();
        file["version"] = serde_json::json!(2);
        assert!(open_vault(&file.to_string(), &key).is_err());

        let mut tampered: serde_json::Value =
            serde_json::from_str(&seal_vault(&VaultData::default(), &key).unwrap()).unwrap();
        tampered["data"] = serde_json::json!("AAAA");
        assert!(open_vault(&tampered.to_string(), &key).is_err());
    }

    #[test]
    fn upsert_updates_the_same_site_and_username_in_place() {
        let mut data = VaultData::default();
        let first = upsert(
            &mut data,
            "https://example.com/login",
            "ada",
            "one",
            Some(" Work ".into()),
            10,
        )
        .unwrap();
        assert_eq!(first.label.as_deref(), Some("Work"));

        let second = upsert(
            &mut data,
            "https://EXAMPLE.com/other",
            "ada",
            "two",
            None,
            20,
        )
        .unwrap();
        assert_eq!(second.id, first.id);
        assert_eq!(second.created_at, 10);
        assert_eq!(second.updated_at, 20);
        assert_eq!(data.records.len(), 1);
        assert_eq!(data.records[0].password, "two");
        assert_eq!(data.records[0].label, None);

        let third = upsert(&mut data, "https://example.com", "grace", "three", None, 30).unwrap();
        assert_ne!(third.id, first.id);
        assert_eq!(data.records.len(), 2);

        let fourth = upsert(&mut data, "https://other.example", "ada", "four", None, 40).unwrap();
        assert_ne!(fourth.id, first.id);
        assert_eq!(data.records.len(), 3);
    }

    #[test]
    fn upsert_needs_a_username_and_a_password() {
        let mut data = VaultData::default();
        assert!(upsert(&mut data, "https://example.com", "  ", "pw", None, 1).is_err());
        assert!(upsert(&mut data, "https://example.com", "ada", "", None, 1).is_err());
        assert!(data.records.is_empty());
    }

    #[test]
    fn fill_requires_the_exact_page_origin() {
        let mut data = VaultData::default();
        let record = upsert(&mut data, "https://example.com", "ada", "pw", None, 1).unwrap();

        assert_eq!(
            login_for_fill(&data, &record.id, "https://example.com:443").unwrap(),
            &record
        );
        assert!(login_for_fill(&data, &record.id, "http://example.com").is_err());
        assert!(login_for_fill(&data, &record.id, "https://www.example.com").is_err());
        assert!(login_for_fill(&data, &record.id, "https://example.com.evil").is_err());
        assert!(login_for_fill(&data, &record.id, "not a url").is_err());
        assert!(login_for_fill(&data, "missing", "https://example.com").is_err());
    }

    #[test]
    fn records_serialize_with_camel_case_keys_for_the_renderer() {
        let record = LoginRecord {
            id: "id".into(),
            origin: "https://example.com".into(),
            username: "ada".into(),
            password: "pw".into(),
            label: None,
            created_at: 1,
            updated_at: 2,
        };
        let value = serde_json::to_value(&record).unwrap();
        assert!(value.get("createdAt").is_some());
        assert!(value.get("created_at").is_none());
        assert!(value.get("label").is_none(), "an absent label is omitted");
    }
}
