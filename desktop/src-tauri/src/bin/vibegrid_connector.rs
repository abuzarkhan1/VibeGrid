//! One stdio MCP server per connected remote connector. The protocol lives in
//! `vibegrid_app_core::mcp_connectors::sidecar` so the native app runs the same
//! server without a second copy.

fn main() {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    std::process::exit(vibegrid_app_core::mcp_connectors::sidecar::run_cli(&args));
}
