//! Design Canvas: a design surface where agents create and revise structured
//! HTML/CSS designs as editable layer trees, and the user edits them beside chat.
//!
//! This crate module holds the pure domain logic (no Tauri dependency):
//! `model` (documents, limits, validation), `sanitize` (allowlists and CSS
//! value rules), `css` (import-time cascade resolution), `html` (HTML to
//! layer tree import), `edit` (atomic layer edits and deltas), `read` (tree,
//! HTML and search reads) and `code` (React/Tailwind source export). The Tauri
//! layer adds storage, commands and events; the web app renders the validated
//! layer model and never parses HTML.

pub mod bridge;
pub mod code;
pub mod css;
pub mod edit;
pub mod guide;
pub mod html;
pub mod model;
pub mod qa;
pub mod read;
pub mod sanitize;
pub mod tools;
