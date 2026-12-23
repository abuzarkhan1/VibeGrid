#[tauri::command]
pub async fn local_prompt_available() -> bool {
    #[cfg(local_prompt_model)]
    {
        extern "C" {
            fn vibegrid_local_model_available() -> bool;
        }
        // SAFETY: No arguments or ownership transfer, returns a Swift Bool via the C ABI.
        unsafe { vibegrid_local_model_available() }
    }
    #[cfg(not(local_prompt_model))]
    false
}

#[tauri::command]
pub async fn enhance_prompt_locally(draft: String) -> Option<String> {
    #[cfg(local_prompt_model)]
    {
        if draft.encode_utf16().count() > 12_000 {
            return None;
        }
        tauri::async_runtime::spawn_blocking(move || rewrite(draft))
            .await
            .ok()?
    }
    #[cfg(not(local_prompt_model))]
    {
        let _ = draft;
        None
    }
}

#[cfg(local_prompt_model)]
fn rewrite(draft: String) -> Option<String> {
    use std::ffi::{CStr, CString};

    extern "C" {
        fn vibegrid_enhance_local(input: *const libc::c_char) -> *mut libc::c_char;
    }

    let input = CString::new(draft).ok()?;
    // SAFETY: Swift copies the input during the call and returns null or a
    // strdup-owned, null-terminated UTF-8 string. Release it with the same allocator.
    unsafe {
        let output = vibegrid_enhance_local(input.as_ptr());
        if output.is_null() {
            return None;
        }
        let text = CStr::from_ptr(output).to_str().ok().map(str::to_owned);
        libc::free(output.cast());
        text
    }
}

#[cfg(all(test, local_prompt_model))]
#[test]
#[ignore = "Requires Apple Intelligence with an available on-device model"]
fn rewrites_a_draft_on_device() {
    let result = rewrite("fix login when the user refreshes the page please".into());
    assert!(result.is_some_and(|text| !text.trim().is_empty()));
}
