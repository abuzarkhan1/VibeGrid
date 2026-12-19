fn main() {
    #[cfg(canvas_feature)]
    {
        let context = tauri::generate_context!("canvas-proof/tauri.conf.json");
        match vibegrid_lib::canvas_worker_runtime_proof::run(context) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
    }
    #[cfg(not(canvas_feature))]
    {
        eprintln!(
            "canvas_worker_runtime_proof needs the Design Canvas feature; build with VIBEGRID_INCLUDE_CANVAS=1."
        );
        std::process::exit(1);
    }
}
