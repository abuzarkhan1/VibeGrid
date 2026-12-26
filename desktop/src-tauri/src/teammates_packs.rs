use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use vibegrid_app::teammates::{
    valid_mascot_color, TeammateAutonomy, TeammateMascot, TEAMMATE_MASCOT_SHAPES,
};

use crate::session_store::SessionStore;
use crate::teammates::load_profiles_db;
use crate::teammates_budget::{get_capabilities_db, TeammateCapabilities};
use crate::vibe::monos_root;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewPackTeammate {
    pub name: String,
    pub role: String,
    pub mascot: TeammateMascot,
    pub instructions: String,
    pub autonomy: TeammateAutonomy,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<TeammateCapabilities>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewPack {
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub teammates: Vec<CrewPackTeammate>,
}

pub fn validate_crew_pack(pack: &CrewPack) -> Result<(), String> {
    if pack.version != 1 {
        return Err(format!("Unsupported Crew Pack version: {}", pack.version));
    }
    if pack.name.trim().is_empty() || pack.name.len() > 120 {
        return Err("Crew Pack name must be 1–120 characters.".to_string());
    }
    if pack.teammates.is_empty() || pack.teammates.len() > 16 {
        return Err("Crew Pack must include 1–16 teammates.".to_string());
    }
    for mate in &pack.teammates {
        if mate.name.trim().is_empty() || mate.name.len() > 80 {
            return Err(format!("Invalid teammate name in pack: '{}'", mate.name));
        }
        if mate.role.len() > 120 {
            return Err(format!("Role too long for teammate '{}'", mate.name));
        }
        if mate.instructions.len() > 16_000 {
            return Err(format!(
                "Instructions too long for teammate '{}'",
                mate.name
            ));
        }
        if !TEAMMATE_MASCOT_SHAPES.contains(&mate.mascot.shape.as_str()) {
            return Err(format!("Invalid mascot shape '{}'", mate.mascot.shape));
        }
        if !valid_mascot_color(&mate.mascot.color) {
            return Err(format!("Invalid mascot color '{}'", mate.mascot.color));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn teammates_export_pack(
    app: AppHandle,
    name: Option<String>,
    description: Option<String>,
) -> Result<String, String> {
    let root = monos_root(&app).ok();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    let profiles = load_profiles_db(&conn, root.as_deref())?;
    let mut teammates = Vec::new();
    for profile in profiles {
        if profile.kind == vibegrid_app::teammates::TeammateKind::Main {
            continue;
        }
        let caps = get_capabilities_db(&conn, &profile.id).ok();
        teammates.push(CrewPackTeammate {
            name: profile.name,
            role: profile.role,
            mascot: profile.mascot,
            instructions: profile.instructions,
            autonomy: profile.autonomy,
            capabilities: caps,
        });
    }
    let pack = CrewPack {
        version: 1,
        name: name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "My VibeGrid Crew".to_string()),
        description: description.unwrap_or_default(),
        teammates,
    };
    serde_json::to_string_pretty(&pack).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_parse_pack(json_text: String) -> Result<CrewPack, String> {
    if json_text.len() > 256_000 {
        return Err("Crew Pack file is too large (max 256 KB).".to_string());
    }
    let pack: CrewPack =
        serde_json::from_str(&json_text).map_err(|e| format!("Invalid Crew Pack JSON: {e}"))?;
    validate_crew_pack(&pack)?;
    Ok(pack)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_good_and_rejects_bad_crew_packs() {
        let good = CrewPack {
            version: 1,
            name: "PR Review Squad".into(),
            description: "Security + QA + Docs".into(),
            teammates: vec![CrewPackTeammate {
                name: "Security".into(),
                role: "AppSec auditor".into(),
                mascot: TeammateMascot {
                    shape: "gem".into(),
                    color: "#e5484d".into(),
                },
                instructions: "Check auth and injection risks.".into(),
                autonomy: TeammateAutonomy::Auto,
                capabilities: None,
            }],
        };
        assert!(validate_crew_pack(&good).is_ok());

        let mut bad_ver = good.clone();
        bad_ver.version = 2;
        assert!(validate_crew_pack(&bad_ver).is_err());

        let mut bad_color = good;
        bad_color.teammates[0].mascot.color = "red".into();
        assert!(validate_crew_pack(&bad_color).is_err());
    }
}
