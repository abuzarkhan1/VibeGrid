pub(crate) mod dap;
pub(crate) mod installer;
pub(crate) mod service;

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
    service.start(&app, input)
}

#[tauri::command(async)]
pub fn debug_action(
    service: tauri::State<DebugService>,
    input: DebugActionInput,
) -> Result<DebugActionResult, String> {
    service.action(input)
}

#[tauri::command]
pub fn debug_poll(
    service: tauri::State<DebugService>,
    session_id: String,
    after: u64,
) -> Result<DebugSnapshot, String> {
    service.poll(&session_id, after)
}
