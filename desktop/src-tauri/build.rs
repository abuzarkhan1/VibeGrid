use std::path::PathBuf;

fn main() {
    canvas_feature();
    local_prompt_model();
    println!("cargo:rerun-if-env-changed=VIBEGRID_TELEMETRY_URL");
    println!("cargo:rerun-if-env-changed=VIBEGRID_REMOTE_NOTICE_URL");
    println!("cargo:rerun-if-env-changed=VIBEGRID_REMOTE_NOTICE_PUBLIC_KEY");
    // EXTERNAL(Cargo / Tauri): tauri::generate_context!() embeds files from icons/ at
    // proc-macro expansion time without Cargo tracking the directory, so
    // cargo:rerun-if-changed=icons is required for incremental rebuilds.
    println!("cargo:rerun-if-changed=icons");
    // EXTERNAL(GNU ld / Windows): On windows-gnu targets, GNU ld exports every symbol from a
    // cdylib and exceeds the 65535 PE export ordinal limit unless symbols are hidden.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
    {
        println!("cargo::rustc-link-arg-cdylib=-Wl,--exclude-libs=ALL,--exclude-all-symbols");
    }
    link_test_manifest();
    // EXTERNAL(tauri-build / Windows): Linker-embedded Windows manifests apply to all target
    // kinds (including tests and examples), while tauri-build only embeds into bins and causes
    // a duplicate-resource linker error unless new_without_app_manifest() is used.
    let attributes = tauri_build::Attributes::new()
        .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}

fn canvas_feature() {
    println!("cargo:rustc-check-cfg=cfg(canvas_feature)");
    println!("cargo:rerun-if-env-changed=VIBEGRID_INCLUDE_CANVAS");
    let release = std::env::var("PROFILE").as_deref() == Ok("release");
    let include = match std::env::var("VIBEGRID_INCLUDE_CANVAS").as_deref() {
        Ok("1") => true,
        Ok("0") => false,
        _ => !release,
    };
    if include {
        println!("cargo:rustc-cfg=canvas_feature");
    }
}

fn link_test_manifest() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows")
        || std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc")
    {
        return;
    }
    // EXTERNAL(Windows): Test executables require an embedded Common Controls v6 manifest on
    // Windows MSVC to launch and render like the bundled app.
    let manifest = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("manifest dir"))
        .parent()
        .expect("workspace root")
        .join("windows.manifest");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}

// Optional on older SDKs and non-Apple targets. Swift weak-links FoundationModels.
fn local_prompt_model() {
    println!("cargo:rustc-check-cfg=cfg(local_prompt_model)");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos")
        || std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() != Ok("aarch64")
    {
        return;
    }
    println!("cargo:rerun-if-changed=macos/PromptEnhance.swift");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("build output"));
    let built = std::process::Command::new("xcrun")
        .args([
            "swiftc",
            "-parse-as-library",
            "-emit-library",
            "-static",
            "-target",
            "arm64-apple-macosx13.0",
            "macos/PromptEnhance.swift",
            "-o",
        ])
        .arg(out.join("libprompt_enhance.a"))
        .status();
    if !built.is_ok_and(|status| status.success()) {
        println!("cargo:warning=On-device prompt enhancement unavailable without Swift");
        return;
    }
    println!("cargo:rustc-cfg=local_prompt_model");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-search=native=/usr/lib/swift");
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    println!("cargo:rustc-link-lib=static=prompt_enhance");
}
