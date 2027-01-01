use serde::Serialize;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub name: Option<String>,
    pub source: &'static str,
    pub photo: Option<String>,
}

fn clean(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty() && !value.eq_ignore_ascii_case("unknown")).then(|| value.to_string())
}

fn git_name() -> Option<String> {
    let mut command = Command::new("git");
    crate::hide_window_console(&mut command);
    let output = command
        .args(["config", "--global", "--get", "user.name"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("PATH", crate::harness::cached_gui_search_path())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    clean(&String::from_utf8_lossy(&output.stdout))
}

fn username() -> Option<String> {
    crate::passwd_identity()
        .and_then(|id| clean(&id.user))
        .or_else(|| std::env::var("USERNAME").ok().and_then(|v| clean(&v)))
        .or_else(|| std::env::var("USER").ok().and_then(|v| clean(&v)))
}

fn choose_name(
    git: Option<String>,
    account: Option<String>,
    username: Option<String>,
) -> (Option<String>, &'static str) {
    if git.is_some() {
        (git, "git")
    } else if account.is_some() {
        (account, "account")
    } else if username.is_some() {
        (username, "username")
    } else {
        (None, "none")
    }
}

#[cfg(any(target_os = "macos", test))]
fn jpeg_data_url(record: &str) -> Option<String> {
    use base64::Engine;
    const MAX_PHOTO_BYTES: usize = 4 * 1024 * 1024;

    let digits: Vec<u8> = record
        .trim_start()
        .strip_prefix("JPEGPhoto:")?
        .bytes()
        .filter(|byte| !byte.is_ascii_whitespace())
        .map(|byte| (byte as char).to_digit(16).map(|digit| digit as u8))
        .collect::<Option<_>>()?;
    if !digits.len().is_multiple_of(2) || digits.len() / 2 > MAX_PHOTO_BYTES {
        return None;
    }
    let bytes: Vec<u8> = digits
        .chunks_exact(2)
        .map(|pair| (pair[0] << 4) | pair[1])
        .collect();
    if !bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:image/jpeg;base64,{encoded}"))
}

#[cfg(target_os = "macos")]
fn account_photo() -> Option<String> {
    let user = crate::passwd_identity()?.user;
    let output = Command::new("/usr/bin/dscl")
        .args([".", "-read", &format!("/Users/{user}"), "JPEGPhoto"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    jpeg_data_url(std::str::from_utf8(&output.stdout).ok()?)
}

#[cfg(not(target_os = "macos"))]
fn account_photo() -> Option<String> {
    None
}

#[tauri::command]
pub async fn user_profile() -> Result<UserProfile, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let account = crate::passwd_identity().and_then(|id| clean(&id.full_name));
        let (name, source) = choose_name(git_name(), account, username());
        UserProfile {
            name,
            source,
            photo: account_photo(),
        }
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_git_then_the_account_then_the_username() {
        let some = |value: &str| Some(value.to_string());
        assert_eq!(
            choose_name(some("Ada L"), some("Ada"), some("ada")),
            (some("Ada L"), "git")
        );
        assert_eq!(
            choose_name(None, some("Ada"), some("ada")),
            (some("Ada"), "account")
        );
        assert_eq!(
            choose_name(None, None, some("ada")),
            (some("ada"), "username")
        );
        assert_eq!(choose_name(None, None, None), (None, "none"));
    }

    #[test]
    fn blank_names_do_not_count() {
        assert_eq!(clean("  \n"), None);
        assert_eq!(clean(" Ada \n"), Some("Ada".to_string()));
    }

    #[test]
    fn decodes_only_real_jpeg_records() {
        assert_eq!(
            jpeg_data_url("JPEGPhoto:\n ffd8ff e0\n").as_deref(),
            Some("data:image/jpeg;base64,/9j/4A==")
        );
        assert_eq!(jpeg_data_url("JPEGPhoto:\n 89504e47\n"), None);
        assert_eq!(jpeg_data_url("JPEGPhoto:\n ffd8ffe\n"), None);
        assert_eq!(jpeg_data_url("No such key: JPEGPhoto"), None);
    }
}
