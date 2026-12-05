// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  OPEN_DOCK_TAB_EVENT,
  defaultEnvironmentSectionVisibility,
  environmentSections,
  loadEnvironmentSectionVisibility,
  requestOpenDockTab,
  saveEnvironmentSectionVisibility,
  setEnvironmentSectionVisible,
  visibleEnvironmentSections,
  type EnvironmentSectionVisibility,
} from "./environmentPanel";

beforeEach(() => {
  localStorage.clear();
});

// VibeGrid's per-section defaults: everything on except the two widget
// sections it ships off, so the card stays a compact row list.
const DEFAULT_VISIBLE: EnvironmentSectionVisibility = {
  actions: true,
  servers: true,
  sidechats: true,
  subagents: true,
  backgroundTasks: true,
  usage: true,
  repository: true,
  pr: true,
  outputs: true,
  editor: true,
  recap: true,
  pinned: true,
  instructions: false,
  notes: false,
};

describe("environment sections", () => {
  it("starts with every registered section visible in VibeGrid order", () => {
    expect(environmentSections.map((section) => [section.id, section.label])).toEqual([
      ["actions", "Actions"],
      ["servers", "Local Servers"],
      ["sidechats", "Side chats"],
      ["subagents", "Subagents"],
      ["backgroundTasks", "Background tasks"],
      ["usage", "Usage"],
      ["repository", "Repository"],
      ["pr", "Pull request"],
      ["outputs", "Outputs"],
      ["editor", "Editor"],
      ["recap", "Recap"],
      ["pinned", "Pinned"],
      ["instructions", "Project instructions"],
      ["notes", "Notepad"],
    ]);
  });

  it("starts with VibeGrid's compact default: instructions and notepad off", () => {
    expect(loadEnvironmentSectionVisibility()).toEqual(DEFAULT_VISIBLE);
    expect(visibleEnvironmentSections().map((section) => section.id)).toEqual([
      "actions",
      "servers",
      "sidechats",
      "subagents",
      "backgroundTasks",
      "usage",
      "repository",
      "pr",
      "outputs",
      "editor",
      "recap",
      "pinned",
    ]);
  });

  it("round-trips a hidden section", () => {
    const next = setEnvironmentSectionVisible("actions", false);
    expect(next).toEqual({ ...DEFAULT_VISIBLE, actions: false });
    expect(loadEnvironmentSectionVisibility()).toEqual({
      ...DEFAULT_VISIBLE,
      actions: false,
    });
    expect(visibleEnvironmentSections().map((section) => section.id)).toEqual([
      "servers",
      "sidechats",
      "subagents",
      "backgroundTasks",
      "usage",
      "repository",
      "pr",
      "outputs",
      "editor",
      "recap",
      "pinned",
    ]);
  });

  it("round-trips an enabled notepad", () => {
    const next = setEnvironmentSectionVisible("notes", true);
    expect(next.notes).toBe(true);
    expect(visibleEnvironmentSections().map((section) => section.id)).toEqual([
      "actions",
      "servers",
      "sidechats",
      "subagents",
      "backgroundTasks",
      "usage",
      "repository",
      "pr",
      "outputs",
      "editor",
      "recap",
      "pinned",
      "notes",
    ]);
  });

  it("saves and loads an explicit visibility map", () => {
    saveEnvironmentSectionVisibility({
      ...DEFAULT_VISIBLE,
      recap: false,
      pinned: false,
    });
    expect(loadEnvironmentSectionVisibility()).toEqual({
      ...DEFAULT_VISIBLE,
      recap: false,
      pinned: false,
    });
    saveEnvironmentSectionVisibility({
      ...DEFAULT_VISIBLE,
      actions: false,
      servers: false,
      notes: true,
    });
    expect(loadEnvironmentSectionVisibility()).toEqual({
      ...DEFAULT_VISIBLE,
      actions: false,
      servers: false,
      notes: true,
    });
  });

  it("ignores unknown ids, non-booleans and broken payloads", () => {
    localStorage.setItem(
      "vibegrid.environmentSectionVisibility",
      JSON.stringify({ workspace: "yes", retired: false }),
    );
    expect(loadEnvironmentSectionVisibility()).toEqual(DEFAULT_VISIBLE);

    localStorage.setItem("vibegrid.environmentSectionVisibility", "[true]");
    expect(loadEnvironmentSectionVisibility()).toEqual(DEFAULT_VISIBLE);

    localStorage.setItem("vibegrid.environmentSectionVisibility", "{");
    expect(loadEnvironmentSectionVisibility()).toEqual(DEFAULT_VISIBLE);
  });

  it("returns a new visibility object instead of mutating the old one", () => {
    const current = defaultEnvironmentSectionVisibility();
    const next = setEnvironmentSectionVisible("actions", false);
    expect(current.actions).toBe(true);
    expect(next).not.toBe(current);
  });

  it("keeps an older stored map from hiding a newly registered section", () => {
    localStorage.setItem(
      "vibegrid.environmentSectionVisibility",
      JSON.stringify({ workspace: false, pinned: false }),
    );
    expect(loadEnvironmentSectionVisibility()).toEqual({
      ...DEFAULT_VISIBLE,
      pinned: false,
    });
  });

  it("registers background tasks right after subagents, on by default", () => {
    const ids = environmentSections.map((section) => section.id);
    expect(ids.indexOf("backgroundTasks")).toBe(ids.indexOf("subagents") + 1);
    expect(defaultEnvironmentSectionVisibility().backgroundTasks).toBe(true);
    expect(setEnvironmentSectionVisible("backgroundTasks", false).backgroundTasks).toBe(false);
    expect(visibleEnvironmentSections().some((section) => section.id === "backgroundTasks")).toBe(false);
  });
});

describe("requestOpenDockTab", () => {
  it("asks the dock to open a tab through a window event", () => {
    const seen: unknown[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(OPEN_DOCK_TAB_EVENT, listener);
    try {
      requestOpenDockTab("background");
      expect(seen).toEqual([{ tab: "background" }]);
    } finally {
      window.removeEventListener(OPEN_DOCK_TAB_EVENT, listener);
    }
  });
});
