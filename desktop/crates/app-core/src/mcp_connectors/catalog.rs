//! The curated connector catalog and the URL rules a connector endpoint must
//! pass. Presets mirror the vendors the reference app validated end to end;
//! vendors that refuse registration or need an app nobody registered are
//! absent, and a custom URL can still use the user's own OAuth app.

use serde::Serialize;
use url::{Host, Url};

pub const MAX_URL_LENGTH: usize = 2048;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Category {
    Popular,
    Developer,
    Productivity,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: &'static str,
    pub label: &'static str,
    /// The vendor's hosted Streamable HTTP endpoint, already normalized.
    pub url: &'static str,
    /// The vendor's own page about this MCP server.
    pub docs: &'static str,
    pub category: Category,
    pub description: &'static str,
    /// The server registers no clients; the user brings their own OAuth app
    /// created at `app_setup_url`.
    pub requires_own_app: bool,
    pub app_setup_url: Option<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UrlError {
    Required,
    TooLong,
    Invalid,
    HttpsRequired,
    Credentials,
    PublicHost,
}

impl UrlError {
    /// The stable code the UI maps to its own copy.
    pub fn code(self) -> &'static str {
        match self {
            UrlError::Required => "required",
            UrlError::TooLong => "too-long",
            UrlError::Invalid => "invalid",
            UrlError::HttpsRequired => "https-required",
            UrlError::Credentials => "credentials",
            UrlError::PublicHost => "public-host",
        }
    }
}

pub fn presets() -> &'static [Preset] {
    &PRESETS
}

pub fn preset(id: &str) -> Option<&'static Preset> {
    PRESETS.iter().find(|preset| preset.id == id)
}

/// Public HTTPS or loopback HTTP without credentials; drops any fragment.
pub fn normalize_url(raw: &str) -> Result<String, UrlError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(UrlError::Required);
    }
    if trimmed.len() > MAX_URL_LENGTH {
        return Err(UrlError::TooLong);
    }
    let mut parsed = Url::parse(trimmed).map_err(|_| UrlError::Invalid)?;
    let local = parsed.scheme() == "http" && parsed.host().is_some_and(is_loopback);
    if parsed.scheme() != "https" && !local {
        return Err(UrlError::HttpsRequired);
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(UrlError::Credentials);
    }
    let host = parsed.host_str().unwrap_or_default();
    if !local && !host.contains('.') {
        return Err(UrlError::PublicHost);
    }
    parsed.set_fragment(None);
    Ok(parsed.to_string())
}

fn is_loopback(host: Host<&str>) -> bool {
    match host {
        Host::Domain(domain) => domain == "localhost",
        Host::Ipv4(address) => address.is_loopback(),
        Host::Ipv6(address) => address.is_loopback(),
    }
}

/// Curated from the reference app's catalog, which admitted each of these
/// through a live OAuth round trip. Vendors that refuse client registration
/// (Figma) or need an app nobody registered (GitHub, Asana) stay absent;
/// a custom URL can still use the user's own app.
static PRESETS: [Preset; 18] = [
    Preset {
        id: "supabase",
        label: "Supabase",
        url: "https://mcp.supabase.com/mcp",
        docs: "https://supabase.com/docs/guides/ai-tools/mcp",
        category: Category::Popular,
        description: "Query Postgres, manage projects, and deploy Edge Functions.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "vercel",
        label: "Vercel",
        url: "https://mcp.vercel.com/",
        docs: "https://vercel.com/docs/agent-resources/vercel-mcp",
        category: Category::Popular,
        description: "Manage projects and deployments, and read deployment logs.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "workos",
        label: "WorkOS",
        url: "https://mcp.workos.com/mcp",
        docs: "https://workos.com/docs/mcp",
        category: Category::Developer,
        description: "Manage users, organizations, SSO, and AuthKit in your dashboard.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "convex",
        label: "Convex",
        url: "https://mcp.convex.dev/mcp",
        docs: "https://docs.convex.dev/ai/overview",
        category: Category::Developer,
        description: "Start Convex apps and get setup and scaling guidance.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "cloudflare",
        label: "Cloudflare",
        url: "https://bindings.mcp.cloudflare.com/mcp",
        docs: "https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/",
        category: Category::Developer,
        description: "Build with Workers, KV, R2, and D1 on your account.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "slack",
        label: "Slack",
        url: "https://mcp.slack.com/mcp",
        docs: "https://docs.slack.dev/ai/slack-mcp-server/",
        category: Category::Popular,
        description: "Search, read, and post in your workspace. Needs your own Slack app.",
        requires_own_app: true,
        app_setup_url: Some("https://api.slack.com/apps"),
    },
    Preset {
        id: "linear",
        label: "Linear",
        url: "https://mcp.linear.app/mcp",
        docs: "https://linear.app/docs/mcp",
        category: Category::Popular,
        description: "Find, create, and update issues, projects, and comments.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "notion",
        label: "Notion",
        url: "https://mcp.notion.com/mcp",
        docs: "https://developers.notion.com/guides/mcp/overview",
        category: Category::Popular,
        description: "Search, read, and edit pages and databases.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "sentry",
        label: "Sentry",
        url: "https://mcp.sentry.dev/mcp",
        docs: "https://mcp.sentry.dev/",
        category: Category::Developer,
        description: "Investigate errors, issues, and releases.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "stripe",
        label: "Stripe",
        url: "https://mcp.stripe.com/",
        docs: "https://docs.stripe.com/mcp",
        category: Category::Popular,
        description: "Work with customers, payments, and Stripe docs.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "neon",
        label: "Neon",
        url: "https://mcp.neon.tech/mcp",
        docs: "https://neon.com/docs/ai/neon-mcp-server",
        category: Category::Developer,
        description: "Manage serverless Postgres projects and branches.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "atlassian",
        label: "Atlassian",
        url: "https://mcp.atlassian.com/v1/mcp",
        docs: "https://www.atlassian.com/platform/rovo-mcp",
        category: Category::Productivity,
        description: "Work with Jira issues and Confluence pages.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "todoist",
        label: "Todoist",
        url: "https://ai.todoist.net/mcp",
        docs: "https://github.com/Doist/todoist-mcp",
        category: Category::Productivity,
        description: "Find, add, and complete tasks and projects.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "posthog",
        label: "PostHog",
        url: "https://mcp.posthog.com/mcp",
        docs: "https://posthog.com/docs/model-context-protocol",
        category: Category::Developer,
        description: "Query product analytics, feature flags, and errors.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "netlify",
        label: "Netlify",
        url: "https://netlify-mcp.netlify.app/mcp",
        docs: "https://docs.netlify.com/build/build-with-ai/agent-setup-guides/agent-setup-overview/",
        category: Category::Developer,
        description: "Create, deploy, and manage Netlify sites.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "railway",
        label: "Railway",
        url: "https://mcp.railway.com/",
        docs: "https://docs.railway.com/ai/mcp-server",
        category: Category::Developer,
        description: "Deploy and manage Railway projects and services.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "prisma",
        label: "Prisma",
        url: "https://mcp.prisma.io/mcp",
        docs: "https://www.prisma.io/docs/ai/tools/mcp-server",
        category: Category::Developer,
        description: "Manage Prisma Postgres databases and backups.",
        requires_own_app: false,
        app_setup_url: None,
    },
    Preset {
        id: "huggingface",
        label: "Hugging Face",
        url: "https://huggingface.co/mcp",
        docs: "https://huggingface.co/docs/hub/agents-mcp",
        category: Category::Developer,
        description: "Search models, datasets, Spaces, and papers.",
        requires_own_app: false,
        app_setup_url: None,
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_https_is_accepted_and_canonicalized() {
        assert_eq!(
            normalize_url("https://mcp.vercel.com/").unwrap(),
            "https://mcp.vercel.com/"
        );
        assert_eq!(
            normalize_url("  https://MCP.Acme.IO/mcp  ").unwrap(),
            "https://mcp.acme.io/mcp"
        );
    }

    #[test]
    fn loopback_http_is_accepted_anywhere_else_needs_https() {
        assert_eq!(
            normalize_url("http://localhost:3000/mcp").unwrap(),
            "http://localhost:3000/mcp"
        );
        assert_eq!(
            normalize_url("http://127.0.0.1:8765/mcp").unwrap(),
            "http://127.0.0.1:8765/mcp"
        );
        // The URL parser canonicalizes IPv4 shorthand before the check.
        assert_eq!(
            normalize_url("http://127.1:3000/mcp").unwrap(),
            "http://127.0.0.1:3000/mcp"
        );
        assert_eq!(
            normalize_url("http://[::1]:9000/mcp").unwrap(),
            "http://[::1]:9000/mcp"
        );
        assert_eq!(
            normalize_url("http://mcp.acme.io/mcp"),
            Err(UrlError::HttpsRequired)
        );
    }

    #[test]
    fn credentials_are_rejected() {
        assert_eq!(
            normalize_url("https://user:secret@mcp.acme.io/mcp"),
            Err(UrlError::Credentials)
        );
        assert_eq!(
            normalize_url("https://user@mcp.acme.io/mcp"),
            Err(UrlError::Credentials)
        );
    }

    #[test]
    fn a_fragment_is_dropped_and_the_query_is_kept() {
        assert_eq!(
            normalize_url("https://mcp.acme.io/mcp?token=x#section").unwrap(),
            "https://mcp.acme.io/mcp?token=x"
        );
    }

    #[test]
    fn length_empty_and_parse_failures_have_their_own_codes() {
        let long = format!("https://mcp.acme.io/{}", "a".repeat(MAX_URL_LENGTH));
        assert_eq!(normalize_url(&long), Err(UrlError::TooLong));
        assert_eq!(normalize_url("   "), Err(UrlError::Required));
        assert_eq!(normalize_url("not a url"), Err(UrlError::Invalid));
        assert_eq!(
            normalize_url("ftp://mcp.acme.io/mcp"),
            Err(UrlError::HttpsRequired)
        );
    }

    #[test]
    fn a_single_label_host_is_refused() {
        assert_eq!(
            normalize_url("https://internal/mcp"),
            Err(UrlError::PublicHost)
        );
    }

    #[test]
    fn every_preset_is_already_normalized() {
        let presets = presets();
        assert_eq!(presets.len(), 18);
        for preset in presets {
            assert_eq!(
                normalize_url(preset.url).as_deref(),
                Ok(preset.url),
                "preset {} has a non-canonical url",
                preset.id
            );
        }
    }

    #[test]
    fn preset_ids_are_unique_and_looked_up_by_id() {
        let presets = presets();
        let mut ids: Vec<_> = presets.iter().map(|preset| preset.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), presets.len());
        assert_eq!(
            preset("supabase").map(|preset| preset.label),
            Some("Supabase")
        );
        assert!(preset("nope").is_none());
    }

    #[test]
    fn only_slack_requires_the_users_own_app() {
        let own_app: Vec<_> = presets()
            .iter()
            .filter(|preset| preset.requires_own_app)
            .collect();
        assert_eq!(own_app.len(), 1);
        assert_eq!(own_app[0].id, "slack");
        assert!(own_app[0].app_setup_url.is_some());
    }

    #[test]
    fn a_serialized_preset_carries_camel_case_keys_and_lowercase_category() {
        let value = serde_json::to_value(preset("slack").unwrap()).unwrap();
        assert_eq!(value["requiresOwnApp"], true);
        assert_eq!(value["category"], "popular");
        assert_eq!(value["appSetupUrl"], "https://api.slack.com/apps");
        assert!(value.get("url").is_some());
        assert!(value.get("docs").is_some());
    }
}
