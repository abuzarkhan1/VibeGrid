//! `npm run native:proof` — runs the live WebKit proof in a real WKWebView.
//!
//! Exit code 0 means every runtime claim passed; anything else prints the
//! report so the failing row is visible.

fn main() {
    match vibegrid_lib::runtime_proof::run() {
        Ok(report) => {
            println!(
                "{}",
                serde_json::to_string_pretty(&report).expect("report serializes")
            );
            if report.passed() {
                println!("vault runtime proof: PASS");
            } else {
                eprintln!("vault runtime proof: FAIL");
                std::process::exit(1);
            }
        }
        Err(error) => {
            eprintln!("vault runtime proof: ERROR {error}");
            std::process::exit(1);
        }
    }
}
