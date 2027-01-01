import {
  ALT,
  IS_MAC,
  IS_WIN,
  MOD,
  SHIFT,
} from "../../../platform/tauri/platform";
import {
  canonicalShortcut,
  isGlobalShortcut,
  QUICK_COMPOSER_DEFAULT_SHORTCUT,
  quickComposerShortcutLabel,
  shortcutFromKeyEvent,
  shortcutTokens,
} from "../../quick-composer/model/quickComposerShortcut";
import { readFlag, writeFlag } from "./storageFlags";
import { CANVAS_INCLUDED } from "../../canvas/model/canvasFeature";

const SECTION_KEY = "vibegrid.settingsSection";

export type SettingsSectionId =
  | "profile"
  | "general"
  | "connections"
  | "mobile"
  | "appearance"
  | "keybindings"
  | "chat"
  | "providers"
  | "accounts"
  | "usage"
  | "mcp"
  | "skills"
  | "crew"
  | "inbox"
  | "worktrees"
  | "hooks"
  | "headless"
  | "archive"
  | "browser";

export type SettingsGroupId = "app" | "agents" | "workspace";

export const SETTINGS_GROUPS: { id: SettingsGroupId; label: string }[] = [
  { id: "app", label: "App" },
  { id: "agents", label: "Agents" },
  { id: "workspace", label: "Workspace" },
];

export type SettingsSection = {
  id: SettingsSectionId;
  group: SettingsGroupId;
  label: string;
  description: string;
  keywords?: string;
};

export const SETTINGS_SECTIONS: SettingsSection[] = [
  {
    id: "profile",
    group: "app",
    label: "Profile",
    description: "Your name, activity and token use in VibeGrid.",
    keywords: "me name avatar photo activity heatmap streak tokens models stats",
  },
  {
    id: "general",
    group: "app",
    label: "General",
    description:
      "The build you are running, how VibeGrid reaches you, and the panels it shows.",
    keywords: "version update sounds notifications notes rail",
  },
  {
    id: "connections",
    group: "app",
    label: "Connections",
    description:
      "Run agents on your other machines.",
    keywords:
      "ssh remote host machine server environment always on",
  },
  {
    id: "mobile",
    group: "app",
    label: "Mobile",
    description: "Use this computer's sessions from your Android phone.",
    keywords: "phone android tailscale pair qr remote device",
  },
  {
    id: "appearance",
    group: "app",
    label: "Appearance",
    description: "Theme, tint, workspace layout, and conversation backgrounds.",
    keywords: "theme dark light color accent zoom scale wallpaper rail sidebar",
  },
  {
    id: "keybindings",
    group: "app",
    label: "Keybindings",
    description: "",
    keywords: "shortcut hotkey keyboard binding",
  },
  {
    id: "chat",
    group: "agents",
    label: "Chat",
    description:
      "How transcripts read, what the composer does with a follow-up, how files save, and how diffs open.",
    keywords:
      "transcript composer prompt message diff review layout format save editor",
  },
  {
    id: "providers",
    group: "agents",
    label: "Providers",
    description:
      "The agent CLIs VibeGrid can drive and the model a new session starts with.",
    keywords: "model harness claude codex gemini cli default hooks agent cli",
  },
  {
    id: "accounts",
    group: "agents",
    label: "Accounts",
    description:
      "Every provider account this computer can run agents as, with its sign-in, command alias and usage.",
    keywords:
      "account sign in login logout profile alias identity organization usage seats",
  },
  {
    id: "usage",
    group: "agents",
    label: "Usage & limits",
    description:
      "See remaining quota and credits for every signed-in provider.",
    keywords:
      "usage limit quota remaining credits reset banked plan meter popover tokens",
  },
  {
    id: "mcp",
    group: "agents",
    label: "MCP",
    description:
      "Find MCP servers across providers and manage their connections.",
    keywords:
      "tools servers connections oauth authenticate login claude codex cursor opencode",
  },
  {
    id: "skills",
    group: "agents",
    label: "Skills",
    description:
      "Discover and manage file skills from project, personal, and harness folders.",
    keywords: "skill instructions prompt",
  },
  {
    id: "crew",
    group: "agents",
    label: "Crew",
    description:
      "Your teammates, how they recap work and message chats, parallel tasks, and the menu bar floating chat.",
    keywords:
      "crew teammates teammate lead mascot recap control merge proof parallel floating menu bar tray",
  },
  {
    id: "inbox",
    group: "workspace",
    label: "Inbox",
    description:
      "Manage Inbox services and notification preferences for each project.",
    keywords:
      "github gitlab linear jira atlassian azure devops connect token integration",
  },
  {
    id: "archive",
    group: "workspace",
    label: "Archive",
    description: "Projects and conversations you have archived.",
    keywords: "archived restore delete hidden",
  },
  {
    id: "worktrees",
    group: "workspace",
    label: "Worktrees",
    description: "Manage additional worktrees for each project.",
    keywords: "git branch worktree working copy project create delete",
  },
  {
    id: "hooks",
    group: "workspace",
    label: "Hooks",
    description:
      "Run user-configured shell commands on session, turn, and tool lifecycle events.",
    keywords:
      "hook lifecycle shell command automation session turn tool gate veto observe",
  },
  {
    id: "headless",
    group: "workspace",
    label: "Headless",
    description:
      "Scoped CLI credentials for running VibeGrid orchestration from CI or automation.",
    keywords: "headless ci automation cli orchestration token run credential",
  },
  {
    id: "browser",
    group: "workspace",
    label: "Browser",
    description:
      "Saved logins for the integrated browser, encrypted on this machine.",
    keywords:
      "browser logins passwords vault autofill master password keychain security",
  },
];

export function settingsSectionsByGroup(): {
  id: SettingsGroupId;
  label: string;
  sections: SettingsSection[];
}[] {
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    sections: SETTINGS_SECTIONS.filter((section) => section.group === group.id),
  })).filter((group) => group.sections.length > 0);
}

export type SettingsEntry = {
  id: string;
  section: SettingsSectionId;
  label: string;
  keywords?: string;
};

export const SETTINGS_INDEX: SettingsEntry[] = [
  {
    id: "mobile-access",
    section: "mobile",
    label: "Phone access",
    keywords: "android tailscale private https pair qr",
  },
  {
    id: "mobile-login",
    section: "mobile",
    label: "Open VibeGrid at login",
    keywords: "startup launch autostart boot",
  },
  {
    id: "anonymous-analytics",
    section: "general",
    label: "Anonymous analytics",
    keywords: "privacy telemetry usage diagnostics consent delete",
  },
  {
    id: "crash-reports",
    section: "general",
    label: "Crash reports",
    keywords: "privacy crash stack native panic diagnostics consent",
  },
  {
    id: "remote-auto-reconnect",
    section: "connections",
    label: "Reconnect automatically",
    keywords:
      "tunnel drop offline revive retry link health background reconnect",
  },
  {
    id: "remote-machines",
    section: "connections",
    label: "Your machines",
    keywords: "ssh remote connect host server environment",
  },
  {
    id: "mcp-servers",
    section: "mcp",
    label: "MCP servers",
    keywords: "claude tools connections oauth authenticate login add remove",
  },
  {
    id: "project-worktrees",
    section: "worktrees",
    label: "Project worktrees",
    keywords: "git branch working copy create delete manage",
  },
  {
    id: "browser-vault-lock",
    section: "browser",
    label: "Vault protection",
    keywords:
      "master password lock unlock keychain key store secure encryption idle",
  },
  {
    id: "browser-offer-save",
    section: "browser",
    label: "Offer to save logins",
    keywords: "prompt ask save password remember",
  },
  {
    id: "browser-saved-logins",
    section: "browser",
    label: "Saved logins",
    keywords: "passwords autofill fill reveal remove origin site username",
  },
  {
    id: "browser-autosave",
    section: "browser",
    label: "Save logins without asking",
    keywords: "autosave offer prompt save password",
  },
  {
    id: "browser-cookie-import",
    section: "browser",
    label: "Import cookies",
    keywords:
      "cookies chrome edge safari import session browser profile host site",
  },
  {
    id: "update",
    section: "general",
    label: "Check for updates",
    keywords:
      "update updates check see for update version upgrade release download install what's new build changelog",
  },
  {
    id: "feedback",
    section: "general",
    label: "Feedback",
    keywords:
      "feedback bug report issue idea request suggestion contact diagnostics",
  },
  {
    id: "diagnostics",
    section: "general",
    label: "Diagnostics",
    keywords:
      "diagnostics export bundle errors logs support report local folder troubleshooting",
  },
  {
    id: "feature-tour",
    section: "general",
    label: "Feature tour",
    keywords:
      "tour onboarding walkthrough replay rail composer changes browser",
  },
  {
    id: "sounds",
    section: "general",
    label: "Sounds",
    keywords: "audio cue chime mute volume",
  },
  {
    id: "notifications",
    section: "general",
    label: "Notifications",
    keywords: "notify alert toast permission reminder background",
  },
  {
    id: "notes",
    section: "general",
    label: "Notes",
    keywords: "notebook markdown rail scratchpad",
  },
  ...(CANVAS_INCLUDED
    ? [
        {
          id: "canvas-enabled",
          section: "general" as const,
          label: "Design Canvas",
          keywords:
            "canvas design editor frames layers library agent visual workspace",
        },
        {
          id: "canvas-qa-strict",
          section: "general" as const,
          label: "Strict design QA",
          keywords:
            "canvas design qa accessibility contrast overflow tap target focus lint strict agent",
        },
      ]
    : []),
  ...(IS_MAC
    ? [
        {
          id: "quick-composer",
          section: "general" as const,
          label: "Quick composer",
          keywords: "spotlight global shortcut hotkey floating prompt anywhere",
        },
        {
          id: "appsnap",
          section: "general" as const,
          label: "App window capture",
          keywords:
            "capture screenshot window picker anywhere shortcut hotkey attach image",
        },
        {
          id: "appsnap-shortcut",
          section: "general" as const,
          label: "Capture shortcut",
          keywords: "global hotkey recorder chord change",
        },
        {
          id: "appsnap-audio-levels",
          section: "general" as const,
          label: "Audio levels only",
          keywords: "microphone mic level trail meter sound audio",
        },
        {
          id: "appsnap-excluded-apps",
          section: "general" as const,
          label: "Excluded apps",
          keywords: "bundle id exclusion ignore skip never capture",
        },
        {
          id: "appsnap-screen-recording",
          section: "general" as const,
          label: "Screen Recording",
          keywords: "permission access system settings grant tcc",
        },
        {
          id: "appsnap-microphone",
          section: "general" as const,
          label: "Microphone",
          keywords: "permission access system settings audio grant",
        },
      ]
    : []),
  {
    id: "computer-use",
    section: "general",
    label: "Computer Use",
    keywords:
      "screen recording permission approval grant revoke kill switch re-arm safety",
  },
  {
    id: "dynamic-island",
    section: "general",
    label: "Dynamic Island",
    keywords: "notch chat crew sessions background approvals live activity",
  },
  {
    id: "working-agents",
    section: "general",
    label: "Working agents",
    keywords: "live running sessions rail card",
  },
  {
    id: "file-tabs",
    section: "general",
    label: "File tabs",
    keywords: "editor open top workspace normal session pane beside chat",
  },
  {
    id: "tab-animations",
    section: "general",
    label: "Tab animations",
    keywords: "motion open close resize transition",
  },
  ...(IS_WIN
    ? [
        {
          id: "close-to-tray",
          section: "general" as const,
          label: "Close to tray",
          keywords: "minimize background quit exit window taskbar windows",
        },
      ]
    : []),
  {
    id: "app-icon",
    section: "appearance",
    label: "App icon",
    keywords: "dock taskbar logo artwork cobalt midnight frost mono",
  },
  {
    id: "theme",
    section: "appearance",
    label: "Theme",
    keywords: "dark light system appearance mode glass wallpaper intensity sidebar opacity",
  },
  {
    id: "my-themes",
    section: "appearance",
    label: "My Themes",
    keywords:
      "custom theme create import export ai wallpaper accent saved themes",
  },
  {
    id: "ui-density",
    section: "appearance",
    label: "Density",
    keywords: "workspace spacing compact standard roomy",
  },
  {
    id: "ui-contrast",
    section: "appearance",
    label: "Contrast",
    keywords: "workspace dividers secondary text",
  },
  {
    id: "ui-motion",
    section: "appearance",
    label: "Motion",
    keywords: "workspace reduced transitions animations",
  },
  {
    id: "field-density",
    section: "appearance",
    label: "Field density",
    keywords: "ascii field ink texture background density new chats",
  },
  {
    id: "hooks-enabled",
    section: "hooks",
    label: "Enable hooks",
    keywords: "workspace hooks lifecycle shell command automation master switch",
  },
  {
    id: "hooks-trust-workspace",
    section: "hooks",
    label: "Trust workspace hooks file",
    keywords: "hooks.json .vibegrid trust workspace config",
  },
  {
    id: "hooks-config",
    section: "hooks",
    label: "Workspace hook file",
    keywords:
      "hooks.json edit add remove hook command matcher timeout observe gate",
  },
  {
    id: "hooks-errors",
    section: "hooks",
    label: "Recent hook errors",
    keywords: "hook errors failures timeouts veto logs",
  },
  {
    id: "accent-color",
    section: "appearance",
    label: "Accent color",
    keywords: "highlight bubble send button tint",
  },
  {
    id: "diff-colors",
    section: "appearance",
    label: "Diff colors",
    keywords:
      "colorblind color blind accessibility added removed red green blue orange high contrast changes",
  },
  {
    id: "hue",
    section: "appearance",
    label: "Hue",
    keywords: "tint color chrome",
  },
  {
    id: "saturation",
    section: "appearance",
    label: "Saturation",
    keywords: "tint color neutral grey gray",
  },
  {
    id: "dark-lightness",
    section: "appearance",
    label: "Dark-mode lightness",
    keywords: "black brightness contrast background",
  },
  {
    id: "interface-scale",
    section: "appearance",
    label: "Interface scale",
    keywords: "zoom font size bigger smaller ui",
  },
  {
    id: "chat-width",
    section: "appearance",
    label: "Chat width",
    keywords: "column width transcript reading wide full narrow",
  },
  {
    id: "base-font-size",
    section: "appearance",
    label: "Base font size",
    keywords: "font size text pixels readability transcript prose reading",
  },
  {
    id: "system-ui-font",
    section: "appearance",
    label: "System UI font",
    keywords: "font typography interface face geist system",
  },
  {
    id: "terminal-font-size",
    section: "appearance",
    label: "Terminal font size",
    keywords: "terminal font size text pixels type",
  },
  {
    id: "terminal-font-family",
    section: "appearance",
    label: "Terminal font family",
    keywords: "terminal font family stack typeface nerd mono",
  },
  {
    id: "collapsed-project-rail",
    section: "appearance",
    label: "Collapsed project rail",
    keywords: "sidebar compact icons hidden navigation layout",
  },
  {
    id: "composer-frost",
    section: "appearance",
    label: "Frost and 3D mascot",
    keywords: "winter cold snow ice crystals composer seasonal effect pet companion animated accent border",
  },
  {
    id: "show-excluded-files",
    section: "appearance",
    label: "Show excluded files",
    keywords: "explorer gitignore ignored hidden files tree",
  },
  {
    id: "nest-agent-created-threads",
    section: "appearance",
    label: "Nest agent-created threads",
    keywords:
      "sidebar nest child threads agent started sessions fold group tree",
  },
  {
    id: "custom-statusline",
    section: "appearance",
    label: "Custom statusline",
    keywords: "footer status bar template provider model branch context cost tokens",
  },
  {
    id: "chat-background",
    section: "appearance",
    label: "Chat background",
    keywords: "wallpaper image picture opacity backdrop",
  },
  {
    id: "transcript-layout",
    section: "chat",
    label: "Transcript layout",
    keywords: "full width chat bubble message",
  },
  {
    id: "anchor-prompts",
    section: "chat",
    label: "Anchor prompts to top",
    keywords: "scroll position sticky message",
  },
  {
    id: "paced-reveal",
    section: "chat",
    label: "Smooth text reveal",
    keywords: "streaming pacing immediate latency performance animation",
  },
  {
    id: "model-controls",
    section: "chat",
    label: "Model controls",
    keywords:
      "effort thinking reasoning fast service tier model picker composer",
  },
  {
    id: "composer-autocorrect",
    section: "chat",
    label: "Autocorrect",
    keywords: "spelling spell check autocorrect typo macos composer",
  },
  {
    id: "composer-predictions",
    section: "chat",
    label: "Suggested replies",
    keywords: "prediction predict next message ghost text tab composer",
  },
  {
    id: "prompt-enhance",
    section: "chat",
    label: "Enhance prompt",
    keywords: "enhance rewrite improve prompt sparkle composer draft",
  },
  {
    id: "auto-compact",
    section: "chat",
    label: "Auto-compact full conversations",
    keywords: "compact context window threshold token limit summarize summary all providers",
  },
  {
    id: "cold-resume",
    section: "chat",
    label: "Ask before cold resume",
    keywords: "idle prompt cache compact context tokens claude resume",
  },
  {
    id: "format-on-save",
    section: "chat",
    label: "Format on save",
    keywords: "prettier quotes editor save format",
  },
  {
    id: "diff-view",
    section: "chat",
    label: "Diff view",
    keywords: "unified editor review changes working tree",
  },
  {
    id: "agent-clis",
    section: "providers",
    label: "Agent CLIs",
    keywords:
      "codex opencode cursor grok pi omp fx hermes antigravity devin binary path",
  },
  {
    id: "provider-accounts",
    section: "accounts",
    label: "Provider accounts",
    keywords:
      "account sign in login rename remove delete credentials profile usage limit quota exhausted",
  },
  {
    id: "show-remaining-usage",
    section: "accounts",
    label: "Show remaining usage",
    keywords: "usage limit meter bar left used quota percent",
  },
  {
    id: "rate-limit-warnings",
    section: "accounts",
    label: "Rate limit warnings",
    keywords:
      "usage limit warning approaching banner tip composer dismiss percent reset",
  },
  {
    id: "mask-emails",
    section: "accounts",
    label: "Mask account emails",
    keywords: "email privacy blur hide screenshot account",
  },
  {
    id: "usage-budget",
    section: "accounts",
    label: "Usage budget alert",
    keywords: "usage spend cost budget alert threshold estimate monthly",
  },
  {
    id: "usage-limits",
    section: "usage",
    label: "Usage & limits",
    keywords:
      "usage limit quota remaining credits reset banked meter provider sign in",
  },
  {
    id: "usage-popover-reset-credits",
    section: "usage",
    label: "Banked resets in popovers",
    keywords: "codex reset credits banked popover details",
  },
  {
    id: "claude-hooks",
    section: "providers",
    label: "Claude Code hooks",
    keywords: "pretooluse settings.json block command notification",
  },
  {
    id: "claude-artifacts",
    section: "providers",
    label: "Claude Artifacts",
    keywords: "design slides publish claude.ai artifact opt-in",
  },
  {
    id: "idle-agents",
    section: "providers",
    label: "Keep idle agents ready",
    keywords: "memory ram cpu performance process warm park background",
  },
  {
    id: "keep-awake",
    section: "providers",
    label: "Keep computer awake",
    keywords: "sleep display lock idle prevent caffeinate screen",
  },
  {
    id: "keep-responsive",
    section: "providers",
    label: "Keep VibeGrid responsive",
    keywords: "priority cpu nice below normal lag stutter performance process",
  },
  {
    id: "project-notifications",
    section: "inbox",
    label: "Project notifications",
    keywords: "mute resume sounds banners reminders categories",
  },
  {
    id: "github",
    section: "inbox",
    label: "GitHub",
    keywords: "gh cli connect pull request sign in",
  },
  {
    id: "gitlab",
    section: "inbox",
    label: "GitLab",
    keywords: "token self-managed merge request connect",
  },
  {
    id: "azuredevops",
    section: "inbox",
    label: "ADO",
    keywords: "azure devops boards repos pull request pat organization connect",
  },
  {
    id: "jira",
    section: "inbox",
    label: "Jira",
    keywords: "atlassian cloud site email api token issues projects connect",
  },
  {
    id: "linear",
    section: "inbox",
    label: "Linear",
    keywords: "api key issues teams connect",
  },
  {
    id: "show-archived",
    section: "archive",
    label: "Show archived in the sidebar",
    keywords: "hidden conversations list",
  },
  {
    id: "crew-roster",
    section: "crew",
    label: "Teammates",
    keywords: "crew teammates roster edit new add teammate lead specialist",
  },
  {
    id: "crew-recap",
    section: "crew",
    label: "Recap",
    keywords: "crew teammate summary recap per request one line per task",
  },
  {
    id: "crew-control-without-asking",
    section: "crew",
    label: "Control chats without asking",
    keywords: "crew teammate cross chat send message ask confirm",
  },
  {
    id: "crew-merge-proof",
    section: "crew",
    label: "Merge proof",
    keywords: "crew teammate merge proof verify checks pull request",
  },
  {
    id: "crew-parallel-tasks",
    section: "crew",
    label: "Parallel tasks",
    keywords: "crew teammate parallel concurrency workers max tasks limit",
  },
  {
    id: "crew-floating-tray",
    section: "crew",
    label: "Menu bar floating chat",
    keywords: "crew teammate floating chat menu bar tray icon mac",
  },
  {
    id: "crew-language",
    section: "crew",
    label: "Crew interface language",
    keywords: "crew i18n locale language localization translate",
  },
  {
    id: "crew-dynamic-island",
    section: "crew",
    label: "Dynamic Island",
    keywords: "crew ambient dynamic island notch status pill approvals",
  },
  {
    id: "crew-agent-dock",
    section: "crew",
    label: "Screen-edge Agent Dock",
    keywords: "crew floating dock screen edge rail auto hide",
  },
  {
    id: "crew-screen-ask",
    section: "crew",
    label: "Ask about the screen",
    keywords: "crew screenshot capture annotate redact screen ask",
  },
  {
    id: "crew-keep-awake",
    section: "crew",
    label: "Keep computer awake",
    keywords: "crew reliability sleep caffeinate awake watches background",
  },
  {
    id: "crew-keep-awake-battery",
    section: "crew",
    label: "Keep awake on battery",
    keywords: "crew reliability laptop battery power sleep lock",
  },
  {
    id: "crew-launch-at-login",
    section: "crew",
    label: "Launch at login",
    keywords: "crew autostart startup login agent boot",
  },
  {
    id: "crew-quit-guard",
    section: "crew",
    label: "Quit guard",
    keywords: "crew quit confirm dialog working tasks safety",
  },
  {
    id: "crew-bubble-style",
    section: "crew",
    label: "Message bubble style",
    keywords: "crew appearance tinted flat chat bubbles",
  },
  {
    id: "crew-chat-backdrop",
    section: "crew",
    label: "Chat backdrop",
    keywords: "crew appearance subtle grid ambient mesh background",
  },
  {
    id: "crew-json-themes",
    section: "crew",
    label: "Custom JSON theme palettes",
    keywords: "crew appearance json theme palette swatches",
  },
  {
    id: "crew.openHq",
    section: "crew",
    label: "Open Crew Mission Control (HQ)",
    keywords: "crew shortcut keybinding hq mission control",
  },
  {
    id: "crew.openWarRoom",
    section: "crew",
    label: "Open #crew War Room",
    keywords: "crew shortcut keybinding war room channel",
  },
  {
    id: "crew.nextTeammate",
    section: "crew",
    label: "Next teammate",
    keywords: "crew shortcut keybinding switch next teammate",
  },
  {
    id: "crew.prevTeammate",
    section: "crew",
    label: "Previous teammate",
    keywords: "crew shortcut keybinding switch previous teammate",
  },
  {
    id: "crew.nextAttention",
    section: "crew",
    label: "Jump to next waiting / unread teammate",
    keywords: "crew shortcut keybinding attention waiting unread",
  },
  {
    id: "crew.toggleInfo",
    section: "crew",
    label: "Toggle teammate details drawer",
    keywords: "crew shortcut keybinding info panel drawer",
  },
  {
    id: "crew.openPlaybooks",
    section: "crew",
    label: "Open Crew Playbooks",
    keywords: "crew shortcut keybinding playbooks workflows",
  },
];

export type SettingsSearchResult = {
  section: SettingsSectionId;
  sectionLabel: string;
  settingId: string | null;
  label: string;
};

function matchScore(
  needle: string,
  label: string,
  keywords?: string,
): number | null {
  const lower = label.toLowerCase();
  if (lower.startsWith(needle)) return 0;
  if (lower.includes(needle)) return 1;
  if (keywords?.toLowerCase().includes(needle)) return 2;
  return null;
}

export function searchSettings(
  query: string,
  limit = 8,
): SettingsSearchResult[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const scored: { score: number; result: SettingsSearchResult }[] = [];

  for (const entry of SETTINGS_INDEX) {
    const score = matchScore(needle, entry.label, entry.keywords);
    if (score == null) continue;
    scored.push({
      score,
      result: {
        section: entry.section,
        sectionLabel: settingsSectionLabel(entry.section),
        settingId: entry.id,
        label: entry.label,
      },
    });
  }

  for (const section of SETTINGS_SECTIONS) {
    const score = matchScore(
      needle,
      section.label,
      `${section.description} ${section.keywords ?? ""}`,
    );
    if (score == null) continue;
    scored.push({
      score: score + 0.5,
      result: {
        section: section.id,
        sectionLabel: section.label,
        settingId: null,
        label: section.label,
      },
    });
  }

  return scored
    .sort(
      (a, b) =>
        a.score - b.score || a.result.label.localeCompare(b.result.label),
    )
    .slice(0, limit)
    .map((item) => item.result);
}

export const SETTINGS_SECTION_DEFAULT: SettingsSectionId = "general";

export function isSettingsSectionId(
  value: unknown,
): value is SettingsSectionId {
  return SETTINGS_SECTIONS.some((section) => section.id === value);
}

export function settingsSectionLabel(id: SettingsSectionId): string {
  return (
    SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "General"
  );
}

export function settingsSectionDescription(id: SettingsSectionId): string {
  return (
    SETTINGS_SECTIONS.find((section) => section.id === id)?.description ?? ""
  );
}

export function loadSettingsSection(): SettingsSectionId {
  try {
    const raw = localStorage.getItem(SECTION_KEY);
    return isSettingsSectionId(raw) ? raw : SETTINGS_SECTION_DEFAULT;
  } catch {
    return SETTINGS_SECTION_DEFAULT;
  }
}

export function saveSettingsSection(id: SettingsSectionId) {
  try {
    localStorage.setItem(SECTION_KEY, id);
  } catch {
  }
}

const FOLLOW_UP_BEHAVIOR_KEY = "vibegrid.followUpBehavior";

const COMPOSER_EFFORT_VISIBLE_KEY = "vibegrid.composerEffortVisible";

const MODEL_CONTROLS_KEY = "vibegrid.modelControls";

const FILE_TAB_MODE_KEY = "vibegrid.fileTabMode";

const TAB_ANIMATIONS_ENABLED_KEY = "vibegrid.tabAnimationsEnabled";

const COLLAPSED_PROJECT_RAIL_MODE_KEY = "vibegrid.collapsedProjectRailMode";

export type FollowUpBehavior = "steer" | "queue";

export const FOLLOW_UP_BEHAVIOR_DEFAULT: FollowUpBehavior = "steer";

export function loadFollowUpBehavior(): FollowUpBehavior {
  try {
    const raw = localStorage.getItem(FOLLOW_UP_BEHAVIOR_KEY);
    return raw === "queue" || raw === "steer"
      ? raw
      : FOLLOW_UP_BEHAVIOR_DEFAULT;
  } catch {
    return FOLLOW_UP_BEHAVIOR_DEFAULT;
  }
}

export function saveFollowUpBehavior(value: FollowUpBehavior) {
  try {
    localStorage.setItem(FOLLOW_UP_BEHAVIOR_KEY, value);
    window.dispatchEvent(new Event("vibegrid:follow-up-behavior-changed"));
  } catch {
  }
}

export type FileTabMode = "pane" | "workspace";

export const FILE_TAB_MODE_DEFAULT: FileTabMode = "pane";

export function loadFileTabMode(): FileTabMode {
  try {
    const raw = localStorage.getItem(FILE_TAB_MODE_KEY);
    return raw === "pane" || raw === "workspace" ? raw : FILE_TAB_MODE_DEFAULT;
  } catch {
    return FILE_TAB_MODE_DEFAULT;
  }
}

export function saveFileTabMode(value: FileTabMode) {
  try {
    localStorage.setItem(FILE_TAB_MODE_KEY, value);
  } catch {
  }
}

export const TAB_ANIMATIONS_ENABLED_DEFAULT = true;

export function loadTabAnimationsEnabled(): boolean {
  return readFlag(TAB_ANIMATIONS_ENABLED_KEY) ?? TAB_ANIMATIONS_ENABLED_DEFAULT;
}

export function saveTabAnimationsEnabled(value: boolean) {
  writeFlag(TAB_ANIMATIONS_ENABLED_KEY, value);
}

export type CollapsedProjectRailMode = "compact" | "hidden";

export const COLLAPSED_PROJECT_RAIL_MODE_DEFAULT: CollapsedProjectRailMode =
  "compact";

export const COLLAPSED_PROJECT_RAIL_MODE_CHANGE_EVENT =
  "vibegrid:collapsed-project-rail-mode-change";

export function loadCollapsedProjectRailMode(): CollapsedProjectRailMode {
  try {
    const raw = localStorage.getItem(COLLAPSED_PROJECT_RAIL_MODE_KEY);
    return raw === "compact" || raw === "hidden"
      ? raw
      : COLLAPSED_PROJECT_RAIL_MODE_DEFAULT;
  } catch {
    return COLLAPSED_PROJECT_RAIL_MODE_DEFAULT;
  }
}

export function saveCollapsedProjectRailMode(value: CollapsedProjectRailMode) {
  try {
    localStorage.setItem(COLLAPSED_PROJECT_RAIL_MODE_KEY, value);
  } catch {
  }
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<CollapsedProjectRailMode>(
      COLLAPSED_PROJECT_RAIL_MODE_CHANGE_EVENT,
      { detail: value },
    ),
  );
}

export function subscribeCollapsedProjectRailMode(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(
    COLLAPSED_PROJECT_RAIL_MODE_CHANGE_EVENT,
    onStoreChange,
  );
  return () =>
    window.removeEventListener(
      COLLAPSED_PROJECT_RAIL_MODE_CHANGE_EVENT,
      onStoreChange,
    );
}

export type ModelControls = "menu" | "beside";

export const MODEL_CONTROLS_DEFAULT: ModelControls = "menu";

export const MODEL_CONTROLS_CHANGE_EVENT = "vibegrid:model-controls-change";

export function loadModelControls(): ModelControls {
  try {
    const raw = localStorage.getItem(MODEL_CONTROLS_KEY);
    if (raw === "menu" || raw === "beside") return raw;
    if (raw == null) {
      const legacy = localStorage.getItem(COMPOSER_EFFORT_VISIBLE_KEY);
      if (legacy === "1" || legacy === "true") return "beside";
    }
  } catch {
  }
  return MODEL_CONTROLS_DEFAULT;
}

export function saveModelControls(value: ModelControls) {
  try {
    localStorage.setItem(MODEL_CONTROLS_KEY, value);
  } catch {
  }
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ModelControls>(MODEL_CONTROLS_CHANGE_EVENT, {
      detail: value,
    }),
  );
}

export function subscribeModelControls(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(MODEL_CONTROLS_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(MODEL_CONTROLS_CHANGE_EVENT, onStoreChange);
}

const NOTES_ENABLED_KEY = "vibegrid.notesEnabled";
export const NOTES_ENABLED_DEFAULT = true;

export const NOTES_ENABLED_CHANGE_EVENT = "vibegrid:notes-enabled-change";

export function loadNotesEnabled(): boolean {
  return readFlag(NOTES_ENABLED_KEY) ?? NOTES_ENABLED_DEFAULT;
}

export function saveNotesEnabled(value: boolean) {
  writeFlag(NOTES_ENABLED_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(NOTES_ENABLED_CHANGE_EVENT, { detail: value }),
  );
}

export function subscribeNotesEnabled(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === NOTES_ENABLED_KEY) onStoreChange();
  };
  window.addEventListener(NOTES_ENABLED_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(NOTES_ENABLED_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

const CANVAS_ENABLED_KEY = "vibegrid.canvasEnabled";

export const CANVAS_ENABLED_DEFAULT = true;

export const CANVAS_ENABLED_CHANGE_EVENT = CANVAS_INCLUDED
  ? "vibegrid:canvas-enabled-change"
  : "";

export function loadCanvasEnabled(): boolean {
  if (!CANVAS_INCLUDED) return false;
  return readFlag(CANVAS_ENABLED_KEY) ?? CANVAS_ENABLED_DEFAULT;
}

export function saveCanvasEnabled(value: boolean) {
  if (!CANVAS_INCLUDED) return;
  writeFlag(CANVAS_ENABLED_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(CANVAS_ENABLED_CHANGE_EVENT, { detail: value }),
  );
}

export function subscribeCanvasEnabled(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CANVAS_ENABLED_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(CANVAS_ENABLED_CHANGE_EVENT, onStoreChange);
}

const CANVAS_QA_STRICT_KEY = "vibegrid.canvasQaStrict";

export const CANVAS_QA_STRICT_DEFAULT = false;

export const CANVAS_QA_STRICT_CHANGE_EVENT = CANVAS_INCLUDED
  ? "vibegrid:canvas-qa-strict-change"
  : "";

export function loadCanvasQaStrict(): boolean {
  if (!CANVAS_INCLUDED) return false;
  return readFlag(CANVAS_QA_STRICT_KEY) ?? CANVAS_QA_STRICT_DEFAULT;
}

export function saveCanvasQaStrict(value: boolean) {
  if (!CANVAS_INCLUDED) return;
  writeFlag(CANVAS_QA_STRICT_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(CANVAS_QA_STRICT_CHANGE_EVENT, { detail: value }),
  );
}

export function subscribeCanvasQaStrict(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CANVAS_QA_STRICT_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(CANVAS_QA_STRICT_CHANGE_EVENT, onStoreChange);
}

const AUTO_COMPACT_ENABLED_KEY = "vibegrid.autoCompactEnabled";

export const AUTO_COMPACT_ENABLED_DEFAULT = false;

export const AUTO_COMPACT_ENABLED_CHANGE_EVENT =
  "vibegrid:auto-compact-enabled-change";

export function loadAutoCompactEnabled(): boolean {
  return readFlag(AUTO_COMPACT_ENABLED_KEY) ?? AUTO_COMPACT_ENABLED_DEFAULT;
}

export function saveAutoCompactEnabled(value: boolean) {
  writeFlag(AUTO_COMPACT_ENABLED_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(AUTO_COMPACT_ENABLED_CHANGE_EVENT, {
      detail: value,
    }),
  );
}

export function subscribeAutoCompactEnabled(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(AUTO_COMPACT_ENABLED_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(AUTO_COMPACT_ENABLED_CHANGE_EVENT, onStoreChange);
}

const COLD_RESUME_ENABLED_KEY = "vibegrid.coldResumeEnabled";

export const COLD_RESUME_ENABLED_DEFAULT = false;

export const COLD_RESUME_ENABLED_CHANGE_EVENT =
  "vibegrid:cold-resume-enabled-change";

export function loadColdResumeEnabled(): boolean {
  return readFlag(COLD_RESUME_ENABLED_KEY) ?? COLD_RESUME_ENABLED_DEFAULT;
}

export function saveColdResumeEnabled(value: boolean) {
  writeFlag(COLD_RESUME_ENABLED_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(COLD_RESUME_ENABLED_CHANGE_EVENT, {
      detail: value,
    }),
  );
}

export function subscribeColdResumeEnabled(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(COLD_RESUME_ENABLED_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(COLD_RESUME_ENABLED_CHANGE_EVENT, onStoreChange);
}

const MONOS_ENABLED_KEY = "vibegrid.monosEnabled";

export const MONOS_ENABLED_DEFAULT = false;

export const MONOS_ENABLED_CHANGE_EVENT = "vibegrid:monos-enabled-change";

export function loadMonosEnabled(): boolean {
  return readFlag(MONOS_ENABLED_KEY) ?? MONOS_ENABLED_DEFAULT;
}

export function saveMonosEnabled(value: boolean) {
  writeFlag(MONOS_ENABLED_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(MONOS_ENABLED_CHANGE_EVENT, { detail: value }),
  );
}

export function subscribeMonosEnabled(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(MONOS_ENABLED_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(MONOS_ENABLED_CHANGE_EVENT, onStoreChange);
}

const MONO_MENU_BAR_KEY = "vibegrid.monoMenuBarIcon";

export const MONO_MENU_BAR_CHANGE_EVENT = "vibegrid:mono-menu-bar-change";

export function loadMonoMenuBarIcon(): boolean {
  return readFlag(MONO_MENU_BAR_KEY) ?? true;
}

export function saveMonoMenuBarIcon(value: boolean) {
  writeFlag(MONO_MENU_BAR_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(MONO_MENU_BAR_CHANGE_EVENT));
}

export function subscribeMonoMenuBarIcon(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(MONO_MENU_BAR_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(MONO_MENU_BAR_CHANGE_EVENT, onStoreChange);
}

const QUICK_COMPOSER_ENABLED_KEY = "vibegrid.quickComposerEnabled";
const QUICK_COMPOSER_SHORTCUT_KEY = "vibegrid.quickComposerShortcut";

export const QUICK_COMPOSER_ENABLED_DEFAULT = true;

export function loadQuickComposerEnabled(): boolean {
  return readFlag(QUICK_COMPOSER_ENABLED_KEY) ?? QUICK_COMPOSER_ENABLED_DEFAULT;
}

export function saveQuickComposerEnabled(value: boolean) {
  writeFlag(QUICK_COMPOSER_ENABLED_KEY, value);
}

export function loadQuickComposerShortcut(): string {
  try {
    const value = localStorage.getItem(QUICK_COMPOSER_SHORTCUT_KEY);
    return value && isGlobalShortcut(value)
      ? value
      : QUICK_COMPOSER_DEFAULT_SHORTCUT;
  } catch {
    return QUICK_COMPOSER_DEFAULT_SHORTCUT;
  }
}

export function saveQuickComposerShortcut(value: string) {
  if (!isGlobalShortcut(value)) return;
  const shortcut = validateKeybindingShortcut(QUICK_COMPOSER_COMMAND, value);
  try {
    localStorage.setItem(QUICK_COMPOSER_SHORTCUT_KEY, shortcut);
  } catch {
  }
}

const SCREEN_ASK_ENABLED_KEY = "vibegrid.screenAskEnabled";
const SCREEN_ASK_SHORTCUT_KEY = "vibegrid.screenAskShortcut";
const SCREEN_ASK_CHANGE_EVENT = "vibegrid:screen-ask-shortcut-change";

export const SCREEN_ASK_COMMAND = "App: Ask About Screen";
export const SCREEN_ASK_ENABLED_DEFAULT = true;
export const SCREEN_ASK_DEFAULT_SHORTCUT = "Option+Shift+Space";

export function normalizeScreenAskShortcut(value: string): string | null {
  const normalized = value
    .trim()
    .split("+")
    .map((part) => {
      const token = part.trim();
      if (token === "Alt") return "Option";
      if (token === "Super" || token === "Meta") return "Command";
      if (token === "Ctrl") return "Control";
      return token;
    })
    .join("+");
  return canonicalShortcut(normalized);
}

export function loadScreenAskEnabled(): boolean {
  return readFlag(SCREEN_ASK_ENABLED_KEY) ?? SCREEN_ASK_ENABLED_DEFAULT;
}

export function saveScreenAskEnabled(value: boolean) {
  writeFlag(SCREEN_ASK_ENABLED_KEY, value);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SCREEN_ASK_CHANGE_EVENT));
  }
}

export function loadScreenAskShortcut(): string {
  try {
    const value = localStorage.getItem(SCREEN_ASK_SHORTCUT_KEY);
    const normalized = value ? normalizeScreenAskShortcut(value) : null;
    return normalized ?? SCREEN_ASK_DEFAULT_SHORTCUT;
  } catch {
    return SCREEN_ASK_DEFAULT_SHORTCUT;
  }
}

export function saveScreenAskShortcut(value: string): string {
  const normalized = normalizeScreenAskShortcut(value);
  if (!normalized) throw new Error("That combination is not a valid shortcut");
  const shortcut = validateKeybindingShortcut(SCREEN_ASK_COMMAND, normalized);
  try {
    localStorage.setItem(SCREEN_ASK_SHORTCUT_KEY, shortcut);
  } catch {
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SCREEN_ASK_CHANGE_EVENT));
  }
  return shortcut;
}

export function subscribeScreenAskShortcut(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === SCREEN_ASK_ENABLED_KEY ||
      event.key === SCREEN_ASK_SHORTCUT_KEY
    ) {
      onStoreChange();
    }
  };
  window.addEventListener(SCREEN_ASK_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SCREEN_ASK_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

const APPSNAP_ENABLED_KEY = "vibegrid.appsnapEnabled";
const APPSNAP_SHORTCUT_KEY = "vibegrid.appsnapShortcut";
const APPSNAP_AUDIO_LEVELS_KEY = "vibegrid.appsnapAudioLevels";
const APPSNAP_EXCLUSIONS_KEY = "vibegrid.appsnapExclusions";

export const APPSNAP_ENABLED_DEFAULT = false;
export const APPSNAP_AUDIO_LEVELS_DEFAULT = false;
export const APPSNAP_DEFAULT_SHORTCUT = "Command+Option+Digit6";

export function loadAppSnapEnabled(): boolean {
  return readFlag(APPSNAP_ENABLED_KEY) ?? APPSNAP_ENABLED_DEFAULT;
}

export function saveAppSnapEnabled(value: boolean) {
  writeFlag(APPSNAP_ENABLED_KEY, value);
}

export function loadAppSnapAudioLevels(): boolean {
  return readFlag(APPSNAP_AUDIO_LEVELS_KEY) ?? APPSNAP_AUDIO_LEVELS_DEFAULT;
}

export function saveAppSnapAudioLevels(value: boolean) {
  writeFlag(APPSNAP_AUDIO_LEVELS_KEY, value);
}

export function loadAppSnapShortcut(): string {
  try {
    const value = localStorage.getItem(APPSNAP_SHORTCUT_KEY);
    return value && isGlobalShortcut(value) ? value : APPSNAP_DEFAULT_SHORTCUT;
  } catch {
    return APPSNAP_DEFAULT_SHORTCUT;
  }
}

export function saveAppSnapShortcut(value: string) {
  if (!isGlobalShortcut(value)) return;
  const shortcut = validateKeybindingShortcut(APPSNAP_COMMAND, value);
  try {
    localStorage.setItem(APPSNAP_SHORTCUT_KEY, shortcut);
  } catch {
  }
}

export function parseAppSnapExclusions(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of text.split(/[\n,]+/)) {
    const bundleId = entry.trim();
    if (!bundleId || seen.has(bundleId)) continue;
    seen.add(bundleId);
    out.push(bundleId);
  }
  return out;
}

export function loadAppSnapExclusions(): string[] {
  try {
    const raw = JSON.parse(
      localStorage.getItem(APPSNAP_EXCLUSIONS_KEY) ?? "[]",
    );
    if (!Array.isArray(raw)) return [];
    return parseAppSnapExclusions(
      raw.filter((entry) => typeof entry === "string").join("\n"),
    );
  } catch {
    return [];
  }
}

export function saveAppSnapExclusions(values: string[]): string[] {
  const clean = parseAppSnapExclusions(values.join("\n"));
  try {
    localStorage.setItem(APPSNAP_EXCLUSIONS_KEY, JSON.stringify(clean));
  } catch {
  }
  return clean;
}

const LIVE_AGENTS_ENABLED_KEY = "vibegrid.liveAgentsEnabled";

export const LIVE_AGENTS_ENABLED_DEFAULT = true;

export const LIVE_AGENTS_ENABLED_CHANGE_EVENT =
  "vibegrid:live-agents-enabled-change";

export function loadLiveAgentsEnabled(): boolean {
  return readFlag(LIVE_AGENTS_ENABLED_KEY) ?? LIVE_AGENTS_ENABLED_DEFAULT;
}

export function saveLiveAgentsEnabled(value: boolean) {
  writeFlag(LIVE_AGENTS_ENABLED_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(LIVE_AGENTS_ENABLED_CHANGE_EVENT, {
      detail: value,
    }),
  );
}

export function subscribeLiveAgentsEnabled(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(LIVE_AGENTS_ENABLED_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(LIVE_AGENTS_ENABLED_CHANGE_EVENT, onStoreChange);
}

const CLOSE_TO_TRAY_KEY = "vibegrid.closeToTray";

export const CLOSE_TO_TRAY_DEFAULT = true;

export function loadCloseToTray(): boolean {
  if (!IS_WIN) return false;
  return readFlag(CLOSE_TO_TRAY_KEY) ?? CLOSE_TO_TRAY_DEFAULT;
}

export function saveCloseToTray(value: boolean) {
  writeFlag(CLOSE_TO_TRAY_KEY, value);
}

const DIFF_VIEWER_KEY = "vibegrid.diffViewer";

export type DiffViewer = "editor" | "unified";

export const DIFF_VIEWER_DEFAULT: DiffViewer = "editor";

export const DIFF_VIEWER_CHANGE_EVENT = "vibegrid:diff-viewer-change";

function isDiffViewer(value: unknown): value is DiffViewer {
  return value === "editor" || value === "unified";
}

export function loadDiffViewer(): DiffViewer {
  try {
    const raw = localStorage.getItem(DIFF_VIEWER_KEY);
    return isDiffViewer(raw) ? raw : DIFF_VIEWER_DEFAULT;
  } catch {
    return DIFF_VIEWER_DEFAULT;
  }
}

export function saveDiffViewer(value: DiffViewer) {
  const next = isDiffViewer(value) ? value : DIFF_VIEWER_DEFAULT;
  try {
    localStorage.setItem(DIFF_VIEWER_KEY, next);
  } catch {
  }
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<DiffViewer>(DIFF_VIEWER_CHANGE_EVENT, { detail: next }),
  );
}

export function subscribeDiffViewer(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(DIFF_VIEWER_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(DIFF_VIEWER_CHANGE_EVENT, onStoreChange);
}

const FORMAT_ON_SAVE_KEY = "vibegrid.formatOnSave";

export const FORMAT_ON_SAVE_DEFAULT = true;

export function loadFormatOnSave(): boolean {
  return readFlag(FORMAT_ON_SAVE_KEY) ?? FORMAT_ON_SAVE_DEFAULT;
}

export function saveFormatOnSave(value: boolean) {
  writeFlag(FORMAT_ON_SAVE_KEY, value);
}

const AUTOSAVE_KEY = "vibegrid.autosave";
const AUTOSAVE_CHANGE_EVENT = "vibegrid:autosave-change";

export const AUTOSAVE_DEFAULT = false;

export function loadAutosave(): boolean {
  return readFlag(AUTOSAVE_KEY) ?? AUTOSAVE_DEFAULT;
}

export function saveAutosave(value: boolean): boolean {
  writeFlag(AUTOSAVE_KEY, value);
  const saved = loadAutosave();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTOSAVE_CHANGE_EVENT));
  }
  return saved;
}

export function subscribeAutosave(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTOSAVE_KEY) onStoreChange();
  };
  window.addEventListener(AUTOSAVE_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(AUTOSAVE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

const CLAUDE_HOOKS_KEY = "vibegrid.claudeHooks";

export const CLAUDE_HOOKS_DEFAULT = true;

export function loadClaudeHooks(): boolean {
  return readFlag(CLAUDE_HOOKS_KEY) ?? CLAUDE_HOOKS_DEFAULT;
}

export function saveClaudeHooks(value: boolean) {
  writeFlag(CLAUDE_HOOKS_KEY, value);
}

const IDLE_AGENT_LIMIT_KEY = "vibegrid.idleAgentLimit";

export const IDLE_AGENT_LIMITS = [0, 1, 2, 3, 5] as const;
export type IdleAgentLimit = (typeof IDLE_AGENT_LIMITS)[number];
export const IDLE_AGENT_LIMIT_DEFAULT: IdleAgentLimit = 3;

export function loadIdleAgentLimit(): IdleAgentLimit {
  try {
    const raw = Number(localStorage.getItem(IDLE_AGENT_LIMIT_KEY) ?? NaN);
    return (
      IDLE_AGENT_LIMITS.find((limit) => limit === raw) ??
      IDLE_AGENT_LIMIT_DEFAULT
    );
  } catch {
    return IDLE_AGENT_LIMIT_DEFAULT;
  }
}

export function saveIdleAgentLimit(value: IdleAgentLimit) {
  try {
    localStorage.setItem(IDLE_AGENT_LIMIT_KEY, String(value));
  } catch {
  }
}

const CTRL = IS_MAC ? "⌃" : "Ctrl+";

export type KeybindingRow = {
  command: string;
  keys: string;
  when: string;
  fixed?: true;
};

export const KEYBINDINGS: KeybindingRow[] = [
  { command: "App: Settings", keys: `${MOD},`, when: "Always" },
  { command: "App: Search", keys: `${MOD}K`, when: "Crew search in Crew, workspace elsewhere except terminal Ctrl+K" },
  { command: "App: Go to File", keys: `${MOD}P`, when: "Always" },
  { command: "App: Command Palette", keys: `${MOD}${SHIFT}P`, when: "Always" },
  { command: "App: Find in Files", keys: `${MOD}${SHIFT}F`, when: "Always" },
  { command: "App: Open Project", keys: `${MOD}O`, when: "Always" },
  { command: "App: Inbox", keys: `${MOD}${SHIFT}I`, when: "Always" },
  { command: "App: Notes", keys: `${MOD}${SHIFT}O`, when: "Always" },
  ...(CANVAS_INCLUDED
    ? [{ command: "App: Canvas", keys: `${MOD}${SHIFT}E`, when: "Always" }]
    : []),
  { command: "App: New Window", keys: `${MOD}${SHIFT}N`, when: "Always" },
  ...(IS_MAC
    ? [
        {
          command: "App: Quick Composer",
          keys: `${MOD}${SHIFT}Space`,
          when: "Anywhere",
        },
      ]
    : []),
  {
    command: SCREEN_ASK_COMMAND,
    keys: `${ALT}${SHIFT}Space`,
    when: "Anywhere",
  },
  { command: "App: Toggle Sidebar", keys: `${MOD}B`, when: "Always" },
  {
    command: "App: Toggle Session Sidebar",
    keys: `${MOD}${SHIFT}B`,
    when: "Always",
  },
  { command: "App: Switch Model", keys: `${MOD}.`, when: "Active composer outside terminals and pickers" },
  { command: "Crew: Open", keys: `${ALT}${MOD}B`, when: "Always" },
  { command: "App: Toggle Mono", keys: `${MOD}I`, when: "Project with a mono" },
  {
    command: "Composer: Toggle Workspace",
    keys: `${MOD}${SHIFT}G`,
    when: "Draft session composer",
  },
  {
    command: "Composer: Cycle Access Mode",
    keys: `${SHIFT}Tab`,
    when: "composerFocus && !compact",
  },
  {
    command: "Composer: Restore Queued Draft",
    keys: `${ALT}↑`,
    when: "composerFocus && hasQueuedMessages",
  },
  {
    command: "Composer: Search Prompt History",
    keys: `${CTRL}R`,
    when: "Local composer or prompt history",
  },
  { command: "View: Reload", keys: `${MOD}${SHIFT}R`, when: "Always" },
  { command: "View: Zoom In", keys: `${MOD}+`, when: "Always" },
  { command: "View: Zoom Out", keys: `${MOD}-`, when: "Always" },
  { command: "View: Reset Zoom", keys: `${MOD}0`, when: "Always" },
  { command: "Tab: New", keys: `${MOD}T`, when: "Always" },
  { command: "Tab: Close Others", keys: `${MOD}${ALT}T`, when: "Always" },
  { command: "Tab: Close All", keys: `${MOD}${SHIFT}W`, when: "Always" },
  { command: "Tab: Next", keys: `${MOD}${SHIFT}]`, when: "Always" },
  { command: "Tab: Previous", keys: `${MOD}${SHIFT}[`, when: "Always" },
  { command: "Tab: Cycle Next", keys: `${CTRL}Tab`, when: "Always" },
  {
    command: "Tab: Cycle Previous",
    keys: `${CTRL}${SHIFT}Tab`,
    when: "Always",
  },
  { command: "Tab: Back", keys: `${MOD}[`, when: "Always" },
  { command: "Tab: Forward", keys: `${MOD}]`, when: "Always" },
  { command: "Tab: Activate 1–8", keys: `${MOD}1 … ${MOD}8`, when: "Always" },
  { command: "Tab: Activate Last", keys: `${MOD}9`, when: "Always" },
  { command: "Session: New", keys: `${MOD}N`, when: "Always" },
  {
    command: "Session: Archive",
    keys: `${MOD}${SHIFT}A`,
    when: "sessionFocus && !overlay",
  },
  {
    command: "Session: Stop",
    keys: "Esc",
    when: "sessionBusy && !terminalFocus",
    fixed: true,
  },
  {
    command: "Session: Previous",
    keys: `${MOD}${SHIFT}↑`,
    when: "!overlay && (!textFocus || emptyComposer)",
  },
  {
    command: "Session: Next",
    keys: `${MOD}${SHIFT}↓`,
    when: "!overlay && (!textFocus || emptyComposer)",
  },
  {
    command: "Session: Previous in Current Tab",
    keys: `${MOD}↑`,
    when: "!overlay && (!textFocus || emptyComposer)",
  },
  {
    command: "Session: Next in Current Tab",
    keys: `${MOD}↓`,
    when: "!overlay && (!textFocus || emptyComposer)",
  },
  {
    command: "Project: Previous",
    keys: `${MOD}${SHIFT}←`,
    when: "!overlay && (!textFocus || emptyComposer)",
  },
  {
    command: "Project: Next",
    keys: `${MOD}${SHIFT}→`,
    when: "!overlay && (!textFocus || emptyComposer)",
  },
  { command: "Pane: Close", keys: `${MOD}W`, when: "Always" },
  { command: "Pane: Split Right", keys: `${MOD}D`, when: "!editorFocus" },
  {
    command: "Pane: Split Down",
    keys: `${MOD}${SHIFT}D`,
    when: "!editorFocus",
  },
  { command: "Pane: Focus Left", keys: `${MOD}${ALT}←`, when: "Always" },
  { command: "Pane: Focus Right", keys: `${MOD}${ALT}→`, when: "Always" },
  { command: "Pane: Focus Up", keys: `${MOD}${ALT}↑`, when: "Always" },
  { command: "Pane: Focus Down", keys: `${MOD}${ALT}↓`, when: "Always" },
  { command: "Terminal: New", keys: `${MOD}\``, when: "Local project" },
  { command: "Terminal: New Tab", keys: `${MOD}${SHIFT}\``, when: "Local project" },
  { command: "Terminal: Toggle Dock", keys: `${MOD}J`, when: "Local project" },
  { command: "Editor: Find", keys: `${MOD}F`, when: "editorFocus" },
  { command: "Editor: Replace", keys: `${MOD}${ALT}F`, when: "editorFocus" },
];

const KEYBINDING_OVERRIDES_KEY = "vibegrid.keybindingOverrides";
const KEYBINDINGS_CHANGE_EVENT = "vibegrid:keybindings-change";

export type KeybindingOverride = {
  disabled?: boolean;
  shortcut?: string;
};

export type KeybindingOverrides = Record<string, KeybindingOverride>;

const VALID_COMMANDS = new Set(
  KEYBINDINGS.filter((row) => !row.fixed).map((row) => row.command),
);

const KEY_CODES: Record<string, string> = {
  " ": "Space",
  Enter: "Enter",
  Space: "Space",
  Tab: "Tab",
  "`": "Backquote",
  "[": "BracketLeft",
  "]": "BracketRight",
  ",": "Comma",
  ".": "Period",
  "+": "Equal",
  "-": "Minus",
  "\\": "Backslash",
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  "←": "ArrowLeft",
  "→": "ArrowRight",
};

const DISPLAY_MODIFIERS: [string, string][] = IS_MAC
  ? [
      ["⌘", "Command"],
      ["⌃", "Control"],
      ["⌥", "Option"],
      ["⇧", "Shift"],
    ]
  : [
      ["Ctrl+", "Control"],
      ["Alt+", "Option"],
      ["Shift+", "Shift"],
    ];

const QUICK_COMPOSER_COMMAND = "App: Quick Composer";
export const APPSNAP_COMMAND = "App: Capture App Window";
const ACTIVATE_RANGE_COMMAND = "Tab: Activate 1–8";

function defaultShortcutsFor(command: string): string[] {
  const row = KEYBINDINGS.find((entry) => entry.command === command);
  if (!row) return [];
  let rest = row.keys;
  const modifiers: string[] = [];
  while (true) {
    const prefix = DISPLAY_MODIFIERS.find(([display]) => rest.startsWith(display));
    if (!prefix) break;
    const [display, modifier] = prefix;
    modifiers.push(modifier);
    rest = rest.slice(display.length);
  }
  const chords = (code: string) => {
    const value = canonicalShortcut(
      modifiers.length ? [...modifiers, code].join("+") : code,
    );
    return value ? [value] : [];
  };
  if (row.keys.includes("…")) {
    return [1, 2, 3, 4, 5, 6, 7, 8].flatMap((digit) => chords(`Digit${digit}`));
  }
  if (/^[A-Za-z]$/.test(rest)) return chords(`Key${rest.toUpperCase()}`);
  if (/^[0-9]$/.test(rest)) return chords(`Digit${rest}`);
  if (KEY_CODES[rest]) return chords(KEY_CODES[rest]);
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(rest)) return chords(rest);
  return [];
}

function bindingChords(command: string, shortcut: string): string[] {
  if (command !== ACTIVATE_RANGE_COMMAND) return [shortcut];
  return Array.from({ length: 8 }, (_, i) => shortcut.replace(/Digit[1-8]$/, "Digit" + (i + 1)));
}

function bindingLabel(command: string, shortcut: string): string {
  const chords = bindingChords(command, shortcut);
  const first = quickComposerShortcutLabel(chords[0]);
  return chords.length === 1 ? first : first + " … " + quickComposerShortcutLabel(chords[7]);
}

function assertAvailable(command: string, chords: string[]) {
  const overrides = loadKeybindingOverrides();
  const owners = new Map<string, string>();
  for (const row of KEYBINDINGS) {
    if (row.command === QUICK_COMPOSER_COMMAND || row.command === SCREEN_ASK_COMMAND) continue;
    const override = overrides[row.command];
    if (override?.disabled) continue;
    const active = override?.shortcut
      ? bindingChords(row.command, override.shortcut)
      : defaultShortcutsFor(row.command);
    for (const chord of active) owners.set(chord, row.command);
  }
  if (loadQuickComposerEnabled()) owners.set(loadQuickComposerShortcut(), QUICK_COMPOSER_COMMAND);
  if (loadScreenAskEnabled()) owners.set(loadScreenAskShortcut(), SCREEN_ASK_COMMAND);
  owners.set(loadAppSnapShortcut(), APPSNAP_COMMAND);
  for (const chord of chords) {
    const owner = owners.get(chord);
    if (owner && owner !== command) throw new Error(`Already used by ${owner}`);
  }
}

function validateShortcut(command: string, shortcut: string): string {
  const canonical = canonicalShortcut(shortcut);
  if (!canonical) throw new Error("That combination is not a valid shortcut");
  if (command === ACTIVATE_RANGE_COMMAND && !/Digit[1-8]$/.test(canonical)) {
    throw new Error("Tab: Activate 1–8 needs a number key from 1 to 8");
  }
  return canonical;
}

export function validateKeybindingShortcut(
  command: string,
  shortcut: string,
): string {
  const canonical = validateShortcut(command, shortcut);
  assertAvailable(command, bindingChords(command, canonical));
  return canonical;
}

let cacheStorage: Storage | null = null;
let cacheRaw: string | null = null;
let cacheValue: KeybindingOverrides = {};

function parseKeybindingOverrides(raw: string | null): KeybindingOverrides {
  const value = JSON.parse(raw ?? "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const next: KeybindingOverrides = {};
  for (const [command, entry] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (!VALID_COMMANDS.has(command) || !entry || typeof entry !== "object")
      continue;
    const override = entry as { disabled?: unknown; shortcut?: unknown };
    const disabled = override.disabled === true;
    const shortcut =
      typeof override.shortcut === "string"
        ? (canonicalShortcut(override.shortcut) ?? undefined)
        : undefined;
    if (shortcut) next[command] = { shortcut };
    else if (disabled) next[command] = { disabled: true };
  }
  return next;
}

export function loadKeybindingOverrides(): KeybindingOverrides {
  try {
    const storage = localStorage;
    const raw = storage.getItem(KEYBINDING_OVERRIDES_KEY);
    if (cacheStorage === storage && cacheRaw === raw) return { ...cacheValue };
    const next = parseKeybindingOverrides(raw);
    cacheStorage = storage;
    cacheRaw = raw;
    cacheValue = next;
    return { ...next };
  } catch {
    return {};
  }
}

export function saveKeybindingOverride(
  command: string,
  override: KeybindingOverride,
): KeybindingOverrides {
  const next = loadKeybindingOverrides();
  if (override.disabled) next[command] = { disabled: true };
  else if (override.shortcut) {
    const shortcut = validateKeybindingShortcut(command, override.shortcut);
    next[command] = { shortcut };
  } else {
    assertAvailable(command, defaultShortcutsFor(command));
    delete next[command];
  }
  try {
    if (Object.keys(next).length) {
      localStorage.setItem(KEYBINDING_OVERRIDES_KEY, JSON.stringify(next));
    } else {
      localStorage.removeItem(KEYBINDING_OVERRIDES_KEY);
    }
  } catch {
    throw new Error("Could not save shortcuts");
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(KEYBINDINGS_CHANGE_EVENT));
  }
  return next;
}

export type ShortcutEvent = Pick<KeyboardEvent, "code"> &
  Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

export function shortcutMatches(
  shortcut: string,
  event: ShortcutEvent,
): boolean {
  // EXTERNAL(DOM): Browser KeyboardEvent modifier properties (metaKey, ctrlKey, altKey,
  // shiftKey) are prototype accessors rather than own properties, so object spreading silently
  // drops them.
  return (
    shortcutFromKeyEvent({
      code: event.code,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
    }) === shortcut
  );
}

function bindingMatches(command: string, shortcut: string, event: ShortcutEvent) {
  if (command === ACTIVATE_RANGE_COMMAND && /^Digit[1-8]$/.test(event.code)) {
    shortcut = shortcut.replace(/Digit[1-8]$/, event.code);
  }
  return shortcutMatches(shortcut, event);
}

export function matchCustomKeybinding(event: ShortcutEvent): string | null {
  for (const [command, override] of Object.entries(loadKeybindingOverrides())) {
    if (override.shortcut && bindingMatches(command, override.shortcut, event)) {
      return command;
    }
  }
  return null;
}

export function keybindingPressed(
  command: string,
  event: ShortcutEvent,
  defaultMatch: boolean,
): boolean {
  const override = loadKeybindingOverrides()[command];
  if (override?.disabled) return false;
  if (override?.shortcut) return bindingMatches(command, override.shortcut, event);
  return defaultMatch;
}

export function keybindingShortcutLabel(
  command: string,
  fallback: string,
): string | null {
  const override = loadKeybindingOverrides()[command];
  if (override?.disabled) return null;
  return override?.shortcut
    ? bindingLabel(command, override.shortcut)
    : fallback;
}

export function keybindingShortcutTokens(
  command: string,
  fallback: string,
): string | null {
  const override = loadKeybindingOverrides()[command];
  if (override?.disabled) return null;
  return override?.shortcut ? shortcutTokens(override.shortcut) : fallback;
}

export function subscribeKeybindings(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEYBINDING_OVERRIDES_KEY) onStoreChange();
  };
  window.addEventListener(KEYBINDINGS_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(KEYBINDINGS_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function currentKeybindings(): KeybindingRow[] {
  const overrides = loadKeybindingOverrides();
  return KEYBINDINGS.map((row) => {
    if (row.command === "App: Quick Composer") {
      return {
        ...row,
        keys: loadQuickComposerEnabled()
          ? quickComposerShortcutLabel(loadQuickComposerShortcut())
          : "Disabled",
      };
    }
    if (row.command === SCREEN_ASK_COMMAND) {
      return {
        ...row,
        keys: loadScreenAskEnabled()
          ? quickComposerShortcutLabel(loadScreenAskShortcut())
          : "Disabled",
      };
    }
    const override = overrides[row.command];
    return {
      ...row,
      keys: override?.disabled
        ? "Disabled"
        : override?.shortcut
          ? bindingLabel(row.command, override.shortcut)
          : row.keys,
    };
  });
}

export function filterKeybindings(
  rows: KeybindingRow[],
  query: string,
): KeybindingRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter(
    (row) =>
      row.command.toLowerCase().includes(needle) ||
      (row.command === "App: Toggle Mono" &&
        "app: toggle vibe".includes(needle)) ||
      (row.command === "App: Inbox" && "app: prs".includes(needle)) ||
      row.keys.toLowerCase().includes(needle) ||
      row.when.toLowerCase().includes(needle),
  );
}
