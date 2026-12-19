fn main() {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    std::process::exit(vibegrid_app::mcp_connectors::sidecar::run_cli(&args));
}
