use std::path::PathBuf;

fn main() {
    link_test_manifest();
}

fn link_test_manifest() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows")
        || std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc")
    {
        return;
    }
    // Test executables need the Common Controls v6 manifest on Windows so
    // they launch and behave like the bundled app. Keep this in sync with
    // src-tauri/build.rs; both crates are one level below the workspace root.
    // This crate has no integration-test target, so `rustc-link-arg-tests` is
    // rejected; `rustc-link-arg` also covers the lib's unit-test executable.
    let manifest = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("manifest dir"))
        .parent()
        .expect("workspace root")
        .join("windows.manifest");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}
