//! Tauri glue for the shared browser vault. The vault itself lives in
//! `vibegrid_app_core::browser_vault` so the native surface runs the same code.

pub use vibegrid_app_core::browser_vault::{fill, keys, service};

pub mod commands;
pub mod cookies;
