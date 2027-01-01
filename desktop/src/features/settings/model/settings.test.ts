import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUTOSAVE_DEFAULT,
  COLLAPSED_PROJECT_RAIL_MODE_DEFAULT,
  searchSettings,
  SETTINGS_INDEX,
  settingsSectionsByGroup,
  MODEL_CONTROLS_DEFAULT,
  DIFF_VIEWER_DEFAULT,
  FORMAT_ON_SAVE_DEFAULT,
  FILE_TAB_MODE_DEFAULT,
  FOLLOW_UP_BEHAVIOR_DEFAULT,
  KEYBINDINGS,
  filterKeybindings,
  LIVE_AGENTS_ENABLED_DEFAULT,
  TAB_ANIMATIONS_ENABLED_DEFAULT,
  loadAutosave,
  loadCollapsedProjectRailMode,
  loadModelControls,
  loadDiffViewer,
  loadKeybindingOverrides,
  loadFormatOnSave,
  loadFileTabMode,
  loadFollowUpBehavior,
  loadLiveAgentsEnabled,
  loadNotesEnabled,
  loadSettingsSection,
  keybindingPressed,
  keybindingShortcutLabel,
  matchCustomKeybinding,
  loadQuickComposerShortcut,
  loadScreenAskEnabled,
  loadScreenAskShortcut,
  loadTabAnimationsEnabled,
  NOTES_ENABLED_DEFAULT,
  saveAutosave,
  saveCollapsedProjectRailMode,
  saveModelControls,
  saveDiffViewer,
  saveFormatOnSave,
  saveFileTabMode,
  saveFollowUpBehavior,
  saveLiveAgentsEnabled,
  saveNotesEnabled,
  saveKeybindingOverride,
  type KeybindingOverride,
  saveQuickComposerShortcut,
  saveScreenAskEnabled,
  saveScreenAskShortcut,
  saveTabAnimationsEnabled,
  SCREEN_ASK_COMMAND,
  SCREEN_ASK_DEFAULT_SHORTCUT,
  validateKeybindingShortcut,
} from "./settings";
import { IS_MAC, MOD, SHIFT } from "../../../platform/tauri/platform";

const MODEL_CONTROLS_KEY = "vibegrid.modelControls";
const LEGACY_EFFORT_VISIBLE_KEY = "vibegrid.composerEffortVisible";
const NOTES_KEY = "vibegrid.notesEnabled";
const KEYBINDING_OVERRIDES_KEY = "vibegrid.keybindingOverrides";
const QUICK_COMPOSER_SHORTCUT_KEY = "vibegrid.quickComposerShortcut";
const LIVE_AGENTS_KEY = "vibegrid.liveAgentsEnabled";
const DIFF_VIEWER_KEY = "vibegrid.diffViewer";
const FORMAT_ON_SAVE_KEY = "vibegrid.formatOnSave";
const AUTOSAVE_KEY = "vibegrid.autosave";
const FILE_TAB_MODE_KEY = "vibegrid.fileTabMode";
const FOLLOW_UP_BEHAVIOR_KEY = "vibegrid.followUpBehavior";
const TAB_ANIMATIONS_KEY = "vibegrid.tabAnimationsEnabled";
const COLLAPSED_PROJECT_RAIL_MODE_KEY = "vibegrid.collapsedProjectRailMode";

describe("follow-up behavior setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(FOLLOW_UP_BEHAVIOR_KEY);
  });

  it("defaults to steer", () => {
    expect(FOLLOW_UP_BEHAVIOR_DEFAULT).toBe("steer");
    expect(loadFollowUpBehavior()).toBe("steer");
  });

  it("persists queue behavior", () => {
    saveFollowUpBehavior("queue");
    expect(loadFollowUpBehavior()).toBe("queue");
  });

  it("ignores unknown stored values", () => {
    localStorage.setItem(FOLLOW_UP_BEHAVIOR_KEY, "interrupt");
    expect(loadFollowUpBehavior()).toBe("steer");
  });
});

function mockLocalStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

describe("model controls setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(MODEL_CONTROLS_KEY);
    localStorage.removeItem(LEGACY_EFFORT_VISIBLE_KEY);
  });

  it("keeps options in the model menu by default", () => {
    expect(MODEL_CONTROLS_DEFAULT).toBe("menu");
    expect(loadModelControls()).toBe("menu");
  });

  it("persists the beside-picker preference", () => {
    saveModelControls("beside");
    expect(localStorage.getItem(MODEL_CONTROLS_KEY)).toBe("beside");
    expect(loadModelControls()).toBe("beside");
    saveModelControls("menu");
    expect(loadModelControls()).toBe("menu");
  });

  it("ignores unknown stored values", () => {
    localStorage.setItem(MODEL_CONTROLS_KEY, "everywhere");
    expect(loadModelControls()).toBe("menu");
  });

  it("migrates the previous effort-control toggle", () => {
    localStorage.setItem(LEGACY_EFFORT_VISIBLE_KEY, "1");
    expect(loadModelControls()).toBe("beside");
    localStorage.setItem(LEGACY_EFFORT_VISIBLE_KEY, "0");
    localStorage.removeItem(MODEL_CONTROLS_KEY);
    expect(loadModelControls()).toBe("menu");
  });
});

describe("notes enabled setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(NOTES_KEY);
  });

  it("defaults to on", () => {
    expect(NOTES_ENABLED_DEFAULT).toBe(true);
    expect(loadNotesEnabled()).toBe(true);
  });

  it("persists an off switch", () => {
    saveNotesEnabled(false);
    expect(localStorage.getItem(NOTES_KEY)).toBe("0");
    expect(loadNotesEnabled()).toBe(false);
    saveNotesEnabled(true);
    expect(loadNotesEnabled()).toBe(true);
  });
});

describe("keybinding overrides", () => {
  beforeEach(mockLocalStorage);

  const key = (
    code: string,
    modifiers: Partial<{
      metaKey: boolean;
      ctrlKey: boolean;
      altKey: boolean;
      shiftKey: boolean;
    }> = {},
  ) => ({
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });

  it("persists a custom shortcut and matches only that combination", () => {
    saveKeybindingOverride("App: Search", { shortcut: "Command+Shift+KeyM" });
    expect(localStorage.getItem(KEYBINDING_OVERRIDES_KEY)).toBe(
      '{"App: Search":{"shortcut":"Command+Shift+KeyM"}}',
    );
    expect(
      keybindingPressed(
        "App: Search",
        key("KeyM", { metaKey: true, shiftKey: true }),
        true,
      ),
    ).toBe(true);
    expect(
      keybindingPressed("App: Search", key("KeyK", { metaKey: true }), true),
    ).toBe(false);
    expect(
      matchCustomKeybinding(key("KeyM", { metaKey: true, shiftKey: true })),
    ).toBe("App: Search");

    saveKeybindingOverride("App: Search", {});
    expect(localStorage.getItem(KEYBINDING_OVERRIDES_KEY)).toBeNull();
  });

  it("matches real keyboard events whose modifiers are prototype accessors", () => {
    saveKeybindingOverride("App: Search", { shortcut: "Control+Shift+KeyM" });
    const prototyped = Object.create({
      code: "KeyM",
      metaKey: false,
      ctrlKey: true,
      altKey: false,
      shiftKey: true,
    }) as Parameters<typeof keybindingPressed>[1];

    expect(keybindingPressed("App: Search", prototyped, false)).toBe(true);
    expect(matchCustomKeybinding(prototyped)).toBe("App: Search");
  });

  it("serves a cached value without letting callers mutate it", () => {
    saveKeybindingOverride("App: Search", { shortcut: "Command+KeyY" });
    const first = loadKeybindingOverrides();
    (first as Record<string, KeybindingOverride>)["App: Go to File"] = {
      disabled: true,
    };
    expect(loadKeybindingOverrides()["App: Go to File"]).toBeUndefined();
  });

  it("disables a shortcut and restores the default", () => {
    saveKeybindingOverride("App: Search", { disabled: true });
    expect(loadKeybindingOverrides()).toEqual({
      "App: Search": { disabled: true },
    });
    expect(
      keybindingPressed("App: Search", key("KeyK", { metaKey: true }), true),
    ).toBe(false);
  });

  it("releases old defaults and prevents conflicting resets", () => {
    const mod = IS_MAC ? "Command" : "Control";
    saveKeybindingOverride("App: Search", { disabled: true });
    saveKeybindingOverride("App: Go to File", { shortcut: mod + "+KeyK" });
    expect(() => saveKeybindingOverride("App: Search", {})).toThrow("App: Go to File");
    saveKeybindingOverride("App: Search", { shortcut: mod + "+KeyP" });
  });

  it("expands the whole activation range and checks every digit for conflicts", () => {
    const command = "Tab: Activate 1–8";
    saveKeybindingOverride(command, { shortcut: "Control+Shift+Digit3" });
    expect(keybindingShortcutLabel(command, "")).toMatch(/1 … .*8/);
    for (let n = 1; n <= 8; n++) {
      const event = key("Digit" + n, { ctrlKey: true, shiftKey: true });
      expect(matchCustomKeybinding(event)).toBe(command);
      expect(keybindingPressed(command, event, false)).toBe(true);
    }
    expect(() => saveKeybindingOverride("App: Search", { shortcut: "Control+Shift+Digit7" })).toThrow(command);
    saveKeybindingOverride(command, { disabled: true });
    saveKeybindingOverride("App: Search", { shortcut: "Control+Shift+Digit7" });
    expect(() => saveKeybindingOverride(command, { shortcut: "Control+Shift+Digit3" })).toThrow("App: Search");
  });

  it("rejects a shortcut already used by another command", () => {
    saveKeybindingOverride("App: Search", { shortcut: "Command+KeyY" });
    expect(() =>
      saveKeybindingOverride("App: Go to File", { shortcut: "Command+KeyY" }),
    ).toThrow("Already used by App: Search");
  });

  it("rejects a shortcut that shadows another command's default", () => {
    const mod = IS_MAC ? "Command" : "Control";
    expect(() =>
      saveKeybindingOverride("App: Search", { shortcut: `${mod}+KeyP` }),
    ).toThrow("Already used by App: Go to File");
    expect(() =>
      saveKeybindingOverride("Tab: New", { shortcut: "Control+Tab" }),
    ).toThrow("Already used by Tab: Cycle Next");
  });

  it("protects every chord in the grouped tab activation range", () => {
    const mod = IS_MAC ? "Command" : "Control";
    for (const digit of [1, 4, 8]) {
      expect(() =>
        saveKeybindingOverride("App: Search", {
          shortcut: `${mod}+Digit${digit}`,
        }),
      ).toThrow("Already used by Tab: Activate 1–8");
    }
  });

  it("rejects a chord the command cannot use and invalid chords", () => {
    expect(() =>
      saveKeybindingOverride("Tab: Activate 1–8", { shortcut: "Control+KeyM" }),
    ).toThrow("needs a number key");
    expect(() =>
      saveKeybindingOverride("App: Search", { shortcut: "KeyK" }),
    ).toThrow("not a valid shortcut");
  });

  it("normalises modifier order when reading stored shortcuts", () => {
    localStorage.setItem(
      KEYBINDING_OVERRIDES_KEY,
      JSON.stringify({ "App: Search": { shortcut: "Shift+Command+KeyM" } }),
    );
    expect(loadKeybindingOverrides()).toEqual({
      "App: Search": { shortcut: "Command+Shift+KeyM" },
    });
  });

  it("ignores malformed, unknown, and invalid stored overrides", () => {
    localStorage.setItem(
      KEYBINDING_OVERRIDES_KEY,
      JSON.stringify({
        "Unknown: Command": { disabled: true },
        "App: Search": { shortcut: "KeyK" },
        "Tab: New": { shortcut: "Command+KeyT" },
      }),
    );
    expect(loadKeybindingOverrides()).toEqual({
      "Tab: New": { shortcut: "Command+KeyT" },
    });
    localStorage.setItem(KEYBINDING_OVERRIDES_KEY, "not-json");
    expect(loadKeybindingOverrides()).toEqual({});
  });
});

describe("quick composer shortcut setting", () => {
  beforeEach(mockLocalStorage);

  it("defaults to the existing shortcut and persists a custom binding", () => {
    expect(loadQuickComposerShortcut()).toBe("Command+Shift+Space");
    saveQuickComposerShortcut("Command+Option+KeyK");
    expect(localStorage.getItem(QUICK_COMPOSER_SHORTCUT_KEY)).toBe(
      "Command+Option+KeyK",
    );
    expect(loadQuickComposerShortcut()).toBe("Command+Option+KeyK");
  });

  it("ignores malformed stored bindings", () => {
    localStorage.setItem(QUICK_COMPOSER_SHORTCUT_KEY, "Shift+Space");
    expect(loadQuickComposerShortcut()).toBe("Command+Shift+Space");
  });
});

describe("screen ask shortcut setting", () => {
  beforeEach(mockLocalStorage);

  it("defaults to Option+Shift+Space, normalizes Alt bindings, persists changes, and enforces conflicts", () => {
    expect(KEYBINDINGS.some((row) => row.command === SCREEN_ASK_COMMAND)).toBe(true);
    expect(loadScreenAskEnabled()).toBe(true);
    expect(loadScreenAskShortcut()).toBe(SCREEN_ASK_DEFAULT_SHORTCUT);

    saveScreenAskShortcut("Alt+Shift+KeyS");
    expect(loadScreenAskShortcut()).toBe("Option+Shift+KeyS");

    expect(() =>
      saveKeybindingOverride("App: Search", { shortcut: "Option+Shift+KeyS" }),
    ).toThrow(`Already used by ${SCREEN_ASK_COMMAND}`);

    expect(() =>
      validateKeybindingShortcut(SCREEN_ASK_COMMAND, "Command+Shift+Space"),
    ).toThrow("Already used by App: Quick Composer");

    expect(() =>
      validateKeybindingShortcut(SCREEN_ASK_COMMAND, "Command+Option+Digit6"),
    ).toThrow("Already used by App: Capture App Window");

    saveScreenAskEnabled(false);
    expect(loadScreenAskEnabled()).toBe(false);
  });
});

describe("live agents enabled setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(LIVE_AGENTS_KEY);
  });

  it("defaults to on", () => {
    expect(LIVE_AGENTS_ENABLED_DEFAULT).toBe(true);
    expect(loadLiveAgentsEnabled()).toBe(true);
  });

  it("persists an off switch", () => {
    saveLiveAgentsEnabled(false);
    expect(localStorage.getItem(LIVE_AGENTS_KEY)).toBe("0");
    expect(loadLiveAgentsEnabled()).toBe(false);
    saveLiveAgentsEnabled(true);
    expect(loadLiveAgentsEnabled()).toBe(true);
  });
});

describe("workspace navigation keybindings", () => {
  it("keeps separate shortcuts for the project rail and session sidebar", () => {
    expect(
      KEYBINDINGS.filter((row) =>
        ["App: Toggle Sidebar", "App: Toggle Session Sidebar"].includes(
          row.command,
        ),
      ),
    ).toEqual([
      { command: "App: Toggle Sidebar", keys: `${MOD}B`, when: "Always" },
      {
        command: "App: Toggle Session Sidebar",
        keys: `${MOD}${SHIFT}B`,
        when: "Always",
      },
    ]);
  });
  it("documents the command palette and reload shortcuts", () => {
    expect(
      KEYBINDINGS.filter((row) =>
        ["App: Command Palette", "View: Reload"].includes(row.command),
      ),
    ).toEqual([
      {
        command: "App: Command Palette",
        keys: `${MOD}${SHIFT}P`,
        when: "Always",
      },
      {
        command: "View: Reload",
        keys: `${MOD}${SHIFT}R`,
        when: "Always",
      },
    ]);
  });
  it("documents the draft workspace toggle", () => {
    expect(
      KEYBINDINGS.find((row) => row.command === "Composer: Toggle Workspace"),
    ).toEqual({
      command: "Composer: Toggle Workspace",
      keys: `${MOD}${SHIFT}G`,
      when: "Draft session composer",
    });
  });
  it("documents session and project cycling in the shortcut list", () => {
    const rows = KEYBINDINGS.filter((row) =>
      /^(Session|Project): (Previous|Next)$/.test(row.command),
    );
    expect(rows.map((row) => row.command)).toEqual([
      "Session: Previous",
      "Session: Next",
      "Project: Previous",
      "Project: Next",
    ]);
    expect(
      rows.every(
        (row) => row.when === "!overlay && (!textFocus || emptyComposer)",
      ),
    ).toBe(true);
  });
  it("documents Escape stopping a busy session as a fixed binding", () => {
    expect(KEYBINDINGS.find((row) => row.command === "Session: Stop")).toEqual({
      command: "Session: Stop",
      keys: "Esc",
      when: "sessionBusy && !terminalFocus",
      fixed: true,
    });
  });
  it("ignores stored overrides for fixed bindings", () => {
    localStorage.setItem(
      KEYBINDING_OVERRIDES_KEY,
      '{"Session: Stop":{"disabled":true}}',
    );
    expect(loadKeybindingOverrides()).toEqual({});
    localStorage.removeItem(KEYBINDING_OVERRIDES_KEY);
  });
  it("documents same-tab session switching", () => {
    expect(
      KEYBINDINGS.filter((row) => row.command.includes("in Current Tab")),
    ).toEqual([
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
    ]);
  });
  it("documents the Canvas view toggle shortcut", () => {
    expect(KEYBINDINGS.find((row) => row.command === "App: Canvas")).toEqual({
      command: "App: Canvas",
      keys: `${MOD}${SHIFT}E`,
      when: "Always",
    });
  });
  it("documents new session and composer access cycling shortcuts", () => {
    expect(KEYBINDINGS.find((row) => row.command === "Session: New")).toEqual({
      command: "Session: New",
      keys: `${MOD}N`,
      when: "Always",
    });
    expect(
      KEYBINDINGS.find((row) => row.command === "Composer: Cycle Access Mode"),
    ).toEqual({
      command: "Composer: Cycle Access Mode",
      keys: `${SHIFT}Tab`,
      when: "composerFocus && !compact",
    });
  });
});

describe("format on save setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(FORMAT_ON_SAVE_KEY);
  });

  it("defaults to on", () => {
    expect(FORMAT_ON_SAVE_DEFAULT).toBe(true);
    expect(loadFormatOnSave()).toBe(true);
  });

  it("persists an off switch", () => {
    saveFormatOnSave(false);
    expect(localStorage.getItem(FORMAT_ON_SAVE_KEY)).toBe("0");
    expect(loadFormatOnSave()).toBe(false);
    saveFormatOnSave(true);
    expect(loadFormatOnSave()).toBe(true);
  });
});

describe("autosave setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(AUTOSAVE_KEY);
  });

  it("defaults to off and persists changes", () => {
    expect(AUTOSAVE_DEFAULT).toBe(false);
    expect(loadAutosave()).toBe(false);
    saveAutosave(true);
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBe("1");
    expect(loadAutosave()).toBe(true);
  });
});

describe("diff viewer setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(DIFF_VIEWER_KEY);
  });

  it("defaults to the editor layout", () => {
    expect(DIFF_VIEWER_DEFAULT).toBe("editor");
    expect(loadDiffViewer()).toBe("editor");
  });

  it("persists the unified layout", () => {
    saveDiffViewer("unified");
    expect(localStorage.getItem(DIFF_VIEWER_KEY)).toBe("unified");
    expect(loadDiffViewer()).toBe("unified");
    saveDiffViewer("editor");
    expect(loadDiffViewer()).toBe("editor");
  });

  it("ignores unknown stored values", () => {
    localStorage.setItem(DIFF_VIEWER_KEY, "split");
    expect(loadDiffViewer()).toBe("editor");
  });
});

describe("file tab mode setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(FILE_TAB_MODE_KEY);
  });

  it("opens files beside chat by default", () => {
    expect(FILE_TAB_MODE_DEFAULT).toBe("pane");
    expect(loadFileTabMode()).toBe("pane");
  });

  it("persists top-level file tabs", () => {
    saveFileTabMode("workspace");
    expect(localStorage.getItem(FILE_TAB_MODE_KEY)).toBe("workspace");
    expect(loadFileTabMode()).toBe("workspace");
  });

  it("ignores unknown stored values", () => {
    localStorage.setItem(FILE_TAB_MODE_KEY, "window");
    expect(loadFileTabMode()).toBe("pane");
  });
});

describe("tab animations setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(TAB_ANIMATIONS_KEY);
  });

  it("defaults to on", () => {
    expect(TAB_ANIMATIONS_ENABLED_DEFAULT).toBe(true);
    expect(loadTabAnimationsEnabled()).toBe(true);
  });

  it("persists an off switch", () => {
    saveTabAnimationsEnabled(false);
    expect(localStorage.getItem(TAB_ANIMATIONS_KEY)).toBe("0");
    expect(loadTabAnimationsEnabled()).toBe(false);
    saveTabAnimationsEnabled(true);
    expect(loadTabAnimationsEnabled()).toBe(true);
  });
});

describe("collapsed project rail setting", () => {
  beforeEach(mockLocalStorage);
  afterEach(() => {
    localStorage.removeItem(COLLAPSED_PROJECT_RAIL_MODE_KEY);
  });

  it("defaults to the icon rail", () => {
    expect(COLLAPSED_PROJECT_RAIL_MODE_DEFAULT).toBe("compact");
    expect(loadCollapsedProjectRailMode()).toBe("compact");
  });

  it("persists the hidden mode and ignores unknown values", () => {
    saveCollapsedProjectRailMode("hidden");
    expect(localStorage.getItem(COLLAPSED_PROJECT_RAIL_MODE_KEY)).toBe(
      "hidden",
    );
    expect(loadCollapsedProjectRailMode()).toBe("hidden");

    localStorage.setItem(COLLAPSED_PROJECT_RAIL_MODE_KEY, "floating");
    expect(loadCollapsedProjectRailMode()).toBe("compact");
  });
});

describe("settings navigation", () => {
  it("lists every section under exactly one rail group", () => {
    const groups = settingsSectionsByGroup();
    expect(groups.map((group) => group.label)).toEqual([
      "App",
      "Agents",
      "Workspace",
    ]);
    expect(groups.flatMap((group) => group.sections.map((s) => s.id))).toEqual([
      "profile",
      "general",
      "connections",
      "mobile",
      "appearance",
      "keybindings",
      "chat",
      "providers",
      "accounts",
      "usage",
      "mcp",
      "skills",
      "crew",
      "inbox",
      "archive",
      "worktrees",
      "hooks",
      "headless",
      "browser",
    ]);
  });

  it("falls back to General for the former Connectors section", () => {
    mockLocalStorage();
    localStorage.setItem("vibegrid.settingsSection", "connectors");

    expect(loadSettingsSection()).toBe("general");
    expect(searchSettings("connectors")).toEqual([]);
  });

  it("points every indexed setting at a real section", () => {
    const sections = new Set(
      settingsSectionsByGroup().flatMap((group) =>
        group.sections.map((section) => section.id),
      ),
    );
    for (const entry of SETTINGS_INDEX) {
      expect(sections.has(entry.section), entry.id).toBe(true);
    }
  });
});

describe("settings search", () => {
  it("returns nothing for an empty query", () => {
    expect(searchSettings("   ")).toEqual([]);
  });

  it("ranks label matches over keyword matches, and pages last", () => {
    expect(searchSettings("color").map((result) => result.label)).toEqual([
      "Accent color",
      "Diff colors",
      "Hue",
      "Saturation",
      "Appearance",
    ]);
  });

  it("finds a setting by a word that is not in its label", () => {
    expect(searchSettings("prettier")[0]).toMatchObject({
      section: "chat",
      settingId: "format-on-save",
      label: "Format on save",
    });
  });

  it("returns a whole page with no setting id", () => {
    expect(searchSettings("skills")).toEqual([
      {
        section: "skills",
        sectionLabel: "Skills",
        settingId: null,
        label: "Skills",
      },
    ]);
  });

  it("finds saved browser logins by their security words", () => {
    expect(searchSettings("vault")[0]).toMatchObject({
      section: "browser",
      sectionLabel: "Browser",
      settingId: "browser-vault-lock",
      label: "Vault protection",
    });
    expect(searchSettings("autofill")[0]).toMatchObject({
      section: "browser",
      settingId: "browser-saved-logins",
    });
  });

  it("finds the check-for-updates setting by update queries", () => {
    expect(searchSettings("see for update")[0]).toMatchObject({
      section: "general",
      settingId: "update",
      label: "Check for updates",
    });
    expect(searchSettings("check for updates")[0]).toMatchObject({
      section: "general",
      settingId: "update",
      label: "Check for updates",
    });
  });

  it("caps the result list", () => {
    expect(searchSettings("e", 4)).toHaveLength(4);
  });
});

it("finds the Vibe shortcut by its displayed name without changing its stored command", () => {
  const matches = filterKeybindings(KEYBINDINGS, "toggle vibe");
  expect(matches.map((row) => row.command)).toContain("App: Toggle Mono");
});
