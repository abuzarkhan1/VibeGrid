fn main() {
    let context = tauri::generate_context!("canvas-proof/tauri.conf.json");
    match vibegrid_lib::canvas_worker_runtime_proof::run(context) {
        Ok(report) => println!("{report}"),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
