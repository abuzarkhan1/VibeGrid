//! Cookie import for the Tauri surface: core decrypts off the main thread,
//! then the batch lands in the same WebKit data store the browser panes read.
//! Cookie values never leave this process and are never logged.

use std::path::Path;
#[cfg(target_os = "macos")]
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;
use vibegrid_app_core::browser_vault::cookies::{
    self, Cookie, CookieProfile, CookieSource, ImportReport, ImportScope,
};

#[cfg(target_os = "macos")]
const INSTALL_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize)]
pub struct SourceEntry {
    id: &'static str,
    label: &'static str,
    profiles: Vec<ProfileEntry>,
}

#[derive(Serialize)]
pub struct ProfileEntry {
    id: String,
    name: String,
}

#[tauri::command]
pub fn browser_vault_cookie_sources() -> Vec<SourceEntry> {
    let Some(home) = std::env::var_os("HOME") else {
        return Vec::new();
    };
    cookies::sources(Path::new(&home))
        .into_iter()
        .map(|entry| SourceEntry {
            id: entry.source.id(),
            label: entry.source.label(),
            profiles: entry
                .profiles
                .into_iter()
                .map(|profile| ProfileEntry {
                    id: profile.id,
                    name: profile.name,
                })
                .collect(),
        })
        .collect()
}

#[tauri::command]
pub async fn browser_vault_import_cookies(
    app: AppHandle,
    source: String,
    profile_id: String,
    scope: String,
    host: Option<String>,
) -> Result<ImportReport, String> {
    let source = CookieSource::from_id(&source)?;
    let scope = import_scope(&scope, host)?;
    let profile = resolve_profile(source, &profile_id)?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let now_unix = (vibegrid_app_core::time::now_ms() / 1000) as i64;
        cookies::import(source, &profile, &scope, now_unix, &std::env::temp_dir())
    })
    .await
    .map_err(|_| "The cookie import stopped unexpectedly.".to_string())??;
    install_on_main(&app, outcome.cookies)?;
    Ok(outcome.report)
}

fn import_scope(scope: &str, host: Option<String>) -> Result<ImportScope, String> {
    match (scope, host) {
        ("site", Some(host)) => cookies::site_scope(&host),
        ("site", None) => cookies::site_scope(""),
        ("profile", _) => Ok(ImportScope::Profile),
        _ => Err("Choose what to import.".to_string()),
    }
}

fn resolve_profile(source: CookieSource, profile_id: &str) -> Result<CookieProfile, String> {
    let Some(home) = std::env::var_os("HOME") else {
        return Err("The home folder is unavailable.".to_string());
    };
    let entry = cookies::sources(Path::new(&home))
        .into_iter()
        .find(|entry| entry.source == source)
        .ok_or_else(|| format!("No {} cookie databases were found.", source.label()))?;
    entry
        .profiles
        .into_iter()
        .find(|profile| profile.id == profile_id)
        .ok_or_else(|| "That browser profile is no longer available.".to_string())
}

#[cfg(target_os = "macos")]
fn install_on_main(app: &AppHandle, cookies: Vec<Cookie>) -> Result<(), String> {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    // If the main thread is too busy to even pick the work up in time, the
    // abandoned flag stops the closure from installing cookies after the
    // command has already reported a failure.
    let abandoned = Arc::new(AtomicBool::new(false));
    let (setup_sender, setup_receiver) = std::sync::mpsc::channel();
    let (done_sender, done_receiver) = std::sync::mpsc::channel();
    let flag = abandoned.clone();
    app.run_on_main_thread(move || {
        let result = submit(cookies, &flag, done_sender);
        let _ = setup_sender.send(result);
    })
    .map_err(|error| error.to_string())?;

    match setup_receiver.recv_timeout(INSTALL_TIMEOUT) {
        Ok(Ok(())) => {}
        Ok(Err(error)) => return Err(error),
        Err(_) => {
            abandoned.store(true, Ordering::SeqCst);
            return Err("The browser did not accept the cookies in time.".into());
        }
    }
    done_receiver.recv_timeout(INSTALL_TIMEOUT).map_err(|_| {
        abandoned.store(true, Ordering::SeqCst);
        "The browser did not confirm the cookies in time.".to_string()
    })?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn install_on_main(_app: &AppHandle, _cookies: Vec<Cookie>) -> Result<(), String> {
    Err("Cookie import is available on macOS only.".into())
}

/// Build the batch on the main thread and hand it to the panes' cookie store
/// with a completion handler. The handler fires on the main queue once WebKit
/// has accepted the write; the command waits for it off the main thread, so a
/// reported success means the store confirmed the batch, not just that it was
/// submitted.
#[cfg(target_os = "macos")]
fn submit(
    cookies: Vec<Cookie>,
    abandoned: &std::sync::atomic::AtomicBool,
    done: std::sync::mpsc::Sender<()>,
) -> Result<(), String> {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::{class, msg_send};
    use objc2_foundation::{
        MainThreadMarker, NSDate, NSHTTPCookie, NSMutableArray, NSMutableDictionary, NSString,
    };
    use std::sync::atomic::Ordering;
    use vibegrid_app_core::browser_vault::cookies::{properties, PropertyValue};

    let Some(mtm) = MainThreadMarker::new() else {
        return Err("Cookie import must run on the main thread.".into());
    };
    let store = cookie_store(mtm);
    let batch: Retained<NSMutableArray<NSHTTPCookie>> = NSMutableArray::new();
    for cookie in &cookies {
        let dictionary: Retained<NSMutableDictionary> = NSMutableDictionary::new();
        for (key, value) in properties(cookie) {
            let key = NSString::from_str(key);
            match value {
                PropertyValue::Text(text) => {
                    let text = NSString::from_str(&text);
                    let _: () = unsafe { msg_send![&dictionary, setObject: &*text, forKey: &*key] };
                }
                PropertyValue::Date(seconds) => {
                    let date = NSDate::dateWithTimeIntervalSince1970(seconds);
                    let _: () = unsafe { msg_send![&dictionary, setObject: &*date, forKey: &*key] };
                }
            }
        }
        let cookie: Option<Retained<NSHTTPCookie>> =
            unsafe { msg_send![class!(NSHTTPCookie), cookieWithProperties: &*dictionary] };
        let Some(cookie) = cookie else {
            return Err("A cookie could not be written to the browser.".into());
        };
        batch.addObject(&cookie);
    }
    if abandoned.load(Ordering::SeqCst) {
        return Err("The cookie import was cancelled.".into());
    }
    let completion = RcBlock::new(move || {
        let _ = done.send(());
    });
    unsafe { store.setCookies_completionHandler(&batch, Some(&completion)) };
    Ok(())
}

/// The store the browser panes read from. Must mirror wry's choice exactly:
/// the named store from macOS 14 on, the default store below that.
#[cfg(target_os = "macos")]
fn cookie_store(
    mtm: objc2_foundation::MainThreadMarker,
) -> objc2::rc::Retained<objc2_web_kit::WKHTTPCookieStore> {
    use objc2_foundation::{NSProcessInfo, NSUUID};
    use objc2_web_kit::WKWebsiteDataStore;

    let store = if NSProcessInfo::processInfo()
        .operatingSystemVersion()
        .majorVersion
        >= 14
    {
        let identifier = NSUUID::from_bytes(crate::browser::webviews::DATA_STORE_ID);
        unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&identifier, mtm) }
    } else {
        unsafe { WKWebsiteDataStore::defaultDataStore(mtm) }
    };
    unsafe { store.httpCookieStore() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_site_scope_needs_a_named_host() {
        assert_eq!(
            import_scope("site", None),
            Err("Name the site whose cookies should move over.".to_string())
        );
        assert_eq!(
            import_scope("site", Some("  github.com ".into())),
            Ok(ImportScope::Site("github.com".into()))
        );
        assert_eq!(
            import_scope("site", Some("   ".into())),
            Err("Name the site whose cookies should move over.".to_string())
        );
    }

    #[test]
    fn a_profile_scope_ignores_any_host() {
        assert_eq!(import_scope("profile", None), Ok(ImportScope::Profile));
        assert_eq!(
            import_scope("profile", Some("github.com".into())),
            Ok(ImportScope::Profile)
        );
        assert_eq!(
            import_scope("everything", None),
            Err("Choose what to import.".to_string())
        );
    }
}
