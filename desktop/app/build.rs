use std::path::PathBuf;

fn main() {
    canvas_feature();
    link_test_manifest();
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
