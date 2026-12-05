fn main() {
    let context = tauri::generate_context!("browser-proof/tauri.conf.json");
    match vibegrid_lib::browser_lifecycle_runtime_proof::run(context) {
        Ok(report) => println!("{report}"),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
