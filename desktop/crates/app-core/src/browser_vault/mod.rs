//! Saved logins for the integrated browser: encrypted at rest, unlocked by the
//! OS key store and/or a master password, usable only through an explicit fill.

pub mod audit;
pub mod capture;
pub mod cookies;
pub mod crypto;
pub mod files;
pub mod fill;
pub mod keys;
pub mod service;
pub mod store;
