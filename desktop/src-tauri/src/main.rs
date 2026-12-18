#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(any(unix, windows))]
    if let Some(code) = vibegrid_lib::saved_pty::maybe_run() {
        std::process::exit(code);
    }
    if let Some(code) = vibegrid_lib::ssh_askpass::maybe_run() {
        std::process::exit(code);
    }
    if std::env::args().nth(1).as_deref() == Some("control") {
        std::process::exit(vibegrid_lib::control_cli::run(
            std::env::args().skip(2).collect(),
        ));
    }
    if std::env::args().nth(1).as_deref() == Some("app") {
        std::process::exit(vibegrid_lib::control_cli::run_app(
            std::env::args().skip(2).collect(),
        ));
    }
    // Design Canvas bridge modes run before GUI initialization: `canvas-mcp`
    // speaks MCP JSON-RPC over stdio and `canvas ...` is the CLI fallback.
    match std::env::args().nth(1).as_deref() {
        Some("canvas-mcp") => {
            if let Err(error) = vibegrid_app::canvas::bridge::mcp_stdio() {
                eprintln!("vibegrid-canvas: {error}");
                std::process::exit(1);
            }
            return;
        }
        Some("canvas") => {
            let args: Vec<String> = std::env::args().skip(2).collect();
            match vibegrid_app::canvas::bridge::client(&args) {
                Ok(value) => println!("{value}"),
                Err(error) => {
                    eprintln!("{error}");
                    std::process::exit(1);
                }
            }
            return;
        }
        _ => {}
    }
    vibegrid_lib::run()
}
