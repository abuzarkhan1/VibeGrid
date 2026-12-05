//! Installed plugins, listed by the provider's own CLI under the account's
//! profile. Read-only: only surfaces the CLI already documents.

use super::Kind;
use crate::accounts::Profile;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginDescriptor {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub marketplace: Option<String>,
}

pub fn list_args(kind: Kind) -> Option<&'static [&'static str]> {
    match kind {
        Kind::Claude | Kind::Codex => Some(&["plugin", "list", "--json"]),
        _ => None,
    }
}

/// Both CLIs answer with installed plugins only: Codex wraps them in an
/// `installed` array, Claude lists them at the top level. Marketplace entries
/// are not installed and never appear here.
pub fn parse(kind: Kind, stdout: &str) -> Vec<PluginDescriptor> {
    if list_args(kind).is_none() {
        return Vec::new();
    }
    let Ok(value) = serde_json::from_str::<Value>(stdout.trim()) else {
        return Vec::new();
    };
    let entries = match (&value, kind) {
        (Value::Array(items), _) => items.as_slice(),
        (Value::Object(map), Kind::Codex) => map
            .get("installed")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default(),
        _ => return Vec::new(),
    };
    let mut plugins: Vec<PluginDescriptor> = Vec::new();
    for entry in entries {
        let Some(object) = entry.as_object() else {
            continue;
        };
        let Some(name) = object
            .get("name")
            .and_then(Value::as_str)
            .filter(|name| !name.trim().is_empty())
        else {
            continue;
        };
        let id = object
            .get("pluginId")
            .and_then(Value::as_str)
            .filter(|id| !id.trim().is_empty())
            .unwrap_or(name)
            .to_owned();
        if plugins.iter().any(|plugin| plugin.id == id) {
            continue;
        }
        let marketplace = object
            .get("marketplaceName")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .or_else(|| id.split_once('@').map(|(_, market)| market.to_owned()))
            .filter(|market| !market.is_empty());
        plugins.push(PluginDescriptor {
            id,
            name: name.to_owned(),
            description: object
                .get("description")
                .and_then(Value::as_str)
                .map(str::to_owned),
            marketplace,
        });
    }
    plugins
}

pub fn probe(
    kind: Kind,
    profile: &Profile,
    binary: &Path,
) -> Result<Vec<PluginDescriptor>, String> {
    let Some(args) = list_args(kind) else {
        return Ok(Vec::new());
    };
    let (code, stdout, _stderr) = super::auth_status::capture(kind, profile, binary, args)?;
    if code != Some(0) {
        return Err(format!("{} plugin list exited with {code:?}", kind.id()));
    }
    Ok(parse(kind, &stdout))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_cli_surfaces_with_a_documented_plugin_list_are_probed() {
        assert_eq!(
            list_args(Kind::Claude),
            Some(["plugin", "list", "--json"].as_slice())
        );
        assert_eq!(
            list_args(Kind::Codex),
            Some(["plugin", "list", "--json"].as_slice())
        );
        assert_eq!(list_args(Kind::Cursor), None);
        assert_eq!(list_args(Kind::OpenCode), None);
        assert_eq!(list_args(Kind::Devin), None);
    }

    #[test]
    fn codex_reads_installed_plugins_and_never_marketplace_entries() {
        let out = r#"{
          "installed": [
            {"pluginId":"reminders@team","name":"reminders","description":"Reminder helpers","marketplaceName":"team","version":"1.2.0"},
            {"pluginId":"bare@team","name":"bare"}
          ],
          "available": [{"pluginId":"extra@team","name":"extra"}]
        }"#;
        let plugins = parse(Kind::Codex, out);
        assert_eq!(plugins.len(), 2);
        assert_eq!(
            plugins[0],
            PluginDescriptor {
                id: "reminders@team".into(),
                name: "reminders".into(),
                description: Some("Reminder helpers".into()),
                marketplace: Some("team".into()),
            }
        );
        assert_eq!(plugins[1].id, "bare@team");
        assert_eq!(plugins[1].description, None);
    }

    #[test]
    fn claude_reads_the_installed_array_and_derives_the_marketplace() {
        let out = r#"[
          {"pluginId":"agent-sdk-dev@claude-plugins-official","name":"agent-sdk-dev"},
          {"name":"no-id","description":"Uses its name as the id"},
          {"pluginId":"broken"},
          "junk"
        ]"#;
        let plugins = parse(Kind::Claude, out);
        assert_eq!(
            plugins.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
            ["agent-sdk-dev@claude-plugins-official", "no-id"]
        );
        assert_eq!(
            plugins[0].marketplace.as_deref(),
            Some("claude-plugins-official")
        );
        assert_eq!(
            plugins[1].description.as_deref(),
            Some("Uses its name as the id")
        );
        assert_eq!(plugins[1].marketplace, None);
    }

    #[test]
    fn duplicates_collapse_and_garbage_reads_empty() {
        let duplicate = r#"[{"pluginId":"a@m","name":"a"},{"pluginId":"a@m","name":"a","description":"second"}]"#;
        assert_eq!(parse(Kind::Claude, duplicate).len(), 1);
        assert!(parse(Kind::Claude, "not json").is_empty());
        assert!(parse(Kind::Claude, "{}").is_empty());
        assert!(parse(Kind::Codex, "[]").is_empty());
        assert!(parse(Kind::Cursor, "[]").is_empty());
    }

    #[cfg(unix)]
    fn fixture(root: &Path, name: &str, body: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = root.join(name);
        std::fs::write(&path, body).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn the_plugin_list_runs_inside_the_account_profile() {
        let fixtures = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let profile = Profile::new("account-work", root.path());
        let binary = fixture(
            fixtures.path(),
            "provider",
            "#!/bin/sh\nprintf '[{\"pluginId\":\"%s@m\",\"name\":\"%s %s %s\"}]' \"$CLAUDE_CONFIG_DIR\" \"$1\" \"$2\" \"$3\"\n",
        );
        let plugins = probe(Kind::Claude, &profile, &binary).unwrap();
        let dir = profile.directory(Kind::Claude).unwrap().unwrap();
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].id, format!("{}@m", dir.display()), "{plugins:?}");
        assert_eq!(plugins[0].name, "plugin list --json");
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_or_missing_plugin_list_is_an_error_not_an_empty_catalog() {
        let fixtures = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let profile = Profile::new("account-work", root.path());
        let failing = fixture(fixtures.path(), "failing", "#!/bin/sh\nexit 3\n");
        assert!(probe(Kind::Codex, &profile, &failing).is_err());
        assert!(probe(
            Kind::Codex,
            &profile,
            &fixtures.path().join("missing-binary")
        )
        .is_err());
        assert_eq!(probe(Kind::Cursor, &profile, &failing).unwrap(), Vec::new());
    }
}
