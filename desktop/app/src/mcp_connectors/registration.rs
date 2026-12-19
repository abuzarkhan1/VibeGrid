use std::path::Path;

use serde_json::{json, Value};

use crate::mcp::{add_mcp_via_cli, remove_mcp_via_cli};

// EXTERNAL(Cursor / OpenCode): Cursor and OpenCode use config files that their CLIs cannot
// rewrite safely, restricting CLI-based MCP connector registration to supported providers.
pub const PROVIDERS: [&str; 2] = ["claude", "codex"];

pub fn provider_config(sidecar: &Path, capability: &Path) -> Value {
    provider_config_with(sidecar, &[], capability)
}

pub fn provider_config_with(command: &Path, leading: &[&str], capability: &Path) -> Value {
    let mut args: Vec<String> = leading.iter().map(|arg| arg.to_string()).collect();
    args.push("--rendezvous".to_string());
    args.push(capability.to_string_lossy().into_owned());
    json!({
        "type": "stdio",
        "command": command.to_string_lossy(),
        "args": args,
    })
}

pub fn register(
    cwd: &Path,
    name: &str,
    config: &Value,
    binary_path: &dyn Fn(&str) -> Option<String>,
) -> Result<usize, String> {
    std::fs::create_dir_all(cwd)
        .map_err(|_| "The connector directory is unavailable.".to_string())?;
    let cwd = cwd.to_string_lossy().to_string();
    let mut registered = 0usize;
    let mut last_error = None;
    for provider in PROVIDERS {
        let path = binary_path(provider);
        let _ = remove_mcp_via_cli(provider, &cwd, name, path.as_deref());
        match add_mcp_via_cli(provider, "user", &cwd, name, config, path.as_deref()) {
            Ok(()) => registered += 1,
            Err(error) => last_error = Some(error),
        }
    }
    if registered == 0 {
        return Err(last_error.unwrap_or_else(|| {
            "No provider CLI is available to register the connector.".to_string()
        }));
    }
    Ok(registered)
}

pub fn unregister(cwd: &Path, name: &str, binary_path: &dyn Fn(&str) -> Option<String>) {
    let cwd = cwd.to_string_lossy().to_string();
    for provider in PROVIDERS {
        let path = binary_path(provider);
        if let Err(error) = remove_mcp_via_cli(provider, &cwd, name, path.as_deref()) {
            eprintln!("vibegrid: could not remove the connector from {provider}: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn the_config_names_the_sidecar_and_the_rendezvous_file() {
        let config = provider_config(
            &PathBuf::from("/opt/vibegrid-connector"),
            &PathBuf::from("/data/connectors/capabilities/abc.json"),
        );
        assert_eq!(config["type"], "stdio");
        assert_eq!(config["command"], "/opt/vibegrid-connector");
        assert_eq!(config["args"][0], "--rendezvous");
        assert_eq!(config["args"][1], "/data/connectors/capabilities/abc.json");
    }

    #[test]
    fn the_config_holds_no_token_field() {
        let config = provider_config(
            &PathBuf::from("/opt/vibegrid-connector"),
            &PathBuf::from("/data/abc.json"),
        );
        let keys: Vec<&String> = config.as_object().unwrap().keys().collect();
        assert_eq!(keys, vec!["args", "command", "type"]);
        assert!(!config.to_string().contains("token"));
    }

    #[test]
    fn a_host_binary_config_puts_its_subcommand_before_the_rendezvous() {
        let config = provider_config_with(
            &PathBuf::from("/Applications/VibeGrid.app/Contents/MacOS/vibegrid-gpui"),
            &["connector"],
            &PathBuf::from("/data/abc.json"),
        );
        assert_eq!(config["type"], "stdio");
        assert_eq!(
            config["command"],
            "/Applications/VibeGrid.app/Contents/MacOS/vibegrid-gpui"
        );
        assert_eq!(
            config["args"],
            serde_json::json!(["connector", "--rendezvous", "/data/abc.json"])
        );
    }
}
