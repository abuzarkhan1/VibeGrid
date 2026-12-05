//! The Node.js debugger surface: a checksum-pinned vscode-js-debug adapter,
//! a bounded DAP client, and launch/attach sessions driven by frontend
//! polling (`debug_poll`). Adapted from a reference implementation of editor debug stack.

pub(crate) mod dap;
pub(crate) mod installer;
pub(crate) mod service;

pub(crate) fn require_debugger(app: &tauri::AppHandle) -> Result<(), String> {
    crate::crash_report::require_policy(app, "debugger", None)
}

use service::{
    DebugActionInput, DebugActionResult, DebugService, DebugSnapshot, DebugStartInput,
    DebugStartResult,
};

#[tauri::command(async)]
pub fn debug_start(
    app: tauri::AppHandle,
    service: tauri::State<DebugService>,
    input: DebugStartInput,
) -> Result<DebugStartResult, String> {
    require_debugger(&app)?;
    service.start(&app, input)
}

#[tauri::command(async)]
pub fn debug_action(
    app: tauri::AppHandle,
    service: tauri::State<DebugService>,
    input: DebugActionInput,
) -> Result<DebugActionResult, String> {
    require_debugger(&app)?;
    service.action(input)
}

#[tauri::command]
pub fn debug_poll(
    app: tauri::AppHandle,
    service: tauri::State<DebugService>,
    session_id: String,
    after: u64,
) -> Result<DebugSnapshot, String> {
    require_debugger(&app)?;
    service.poll(&session_id, after)
}
