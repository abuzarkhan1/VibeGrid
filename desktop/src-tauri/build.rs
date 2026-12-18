use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=VIBEGRID_TELEMETRY_URL");
    println!("cargo:rerun-if-env-changed=VIBEGRID_REMOTE_NOTICE_URL");
    println!("cargo:rerun-if-env-changed=VIBEGRID_REMOTE_NOTICE_PUBLIC_KEY");
    // generate_context! embeds icons; cargo ignores them unless we watch here.
    println!("cargo:rerun-if-changed=icons");
    // GNU ld exports every symbol from the Tauri cdylib and blows past the
    // 65535 PE ordinal limit. Hide them; the desktop exe links the rlib.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
    {
        println!("cargo::rustc-link-arg-cdylib=-Wl,--exclude-libs=ALL,--exclude-all-symbols");
    }
    link_test_manifest();
    // The manifest is embedded through the linker for every target kind, so
    // unit-test, example and sidecar executables get it too. tauri-build only
    // links its resource into bins, and embedding a second manifest resource
    // is a duplicate-resource error.
    let attributes = tauri_build::Attributes::new()
        .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}

fn link_test_manifest() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows")
        || std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc")
    {
        return;
    }
    // Test executables need the Common Controls v6 manifest on Windows so
    // they launch and behave like the bundled app. Keep this in sync with
    // app/build.rs; both crates are one level below the workspace root.
    let manifest = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("manifest dir"))
        .parent()
        .expect("workspace root")
        .join("windows.manifest");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}
