// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { loadCrewShortcuts } from "../model/crewShortcuts";
import { deriveChannelWaitItems } from "../model/crewChannels";
import { buildWatchFromForm, DEFAULT_WATCH_FORM } from "../model/watchForm";
import { approvePlaybookGate, evaluateDagStageRun } from "../model/playbookRuntime";
import { applyCustomThemePalette } from "../model/crewAppearance";
import {
  buildDuplicateTeammateDraft,
  exportTeammateTemplateJson,
  parseCrewDeepLink,
} from "../model/teammatesLifecycle";
import { buildWarRoomPromptForTeammate } from "../model/warRoom";
import type { PlaybookGraph } from "../model/playbookGraph";
import { CrewVisualFrame } from "./CrewVisualFrame";
import { CrewHqView } from "./CrewHqView";
import { saveCrewLocale } from "../model/crewI18n";
import {
  resetTeammatesStoreForTests,
  updateTeammatesState,
} from "../model/teammatesStore";
import type { TeammateProfile, TeammateTask } from "../model/types";

let roots: Array<{ root: Root; host: HTMLDivElement }> = [];

afterEach(() => {
  saveCrewLocale("en");
  resetTeammatesStoreForTests();
  for (const r of roots) {
    act(() => {
      r.root.unmount();
    });
    r.host.remove();
  }
  roots = [];
  document.body.innerHTML = "";
});

describe("Crew production wiring verification", () => {
  it("uses non-colliding Mod+Alt+P shortcut for Playbooks instead of Mod+Shift+P", () => {
    localStorage.removeItem("vibegrid:crew-shortcuts");
    const bindings = loadCrewShortcuts();
    expect(bindings["crew.openPlaybooks"]).toBe("Mod+Alt+P");
  });

  it("maps real backend queue reasons in ChannelWaitBanner derivation", () => {
    const profiles = [
      { id: "tm-qa", name: "QA" } as TeammateProfile,
    ];
    const tasks: TeammateTask[] = [
      {
        taskId: "t1",
        teammateId: "tm-qa",
        title: "Verify build",
        targetProjectCwd: "/tmp/repo",
        stoppedByUser: false,
        revision: 1,
        state: "queued",
        queueReason: "waiting-slot",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        taskId: "t2",
        teammateId: "tm-qa",
        title: "Patch repo",
        targetProjectCwd: "/tmp/repo",
        stoppedByUser: false,
        revision: 1,
        state: "waiting",
        queueReason: "link-project",
        createdAt: 2,
        updatedAt: 2,
      },
    ];
    const items = deriveChannelWaitItems(tasks, profiles);
    expect(items.map((i) => i.reason)).toEqual(["concurrency-cap", "worktree-lock"]);
  });

  it("renders localized HQ heading via useCrewText() and mounts Follow-Ups + Workspace Apps tabs", () => {
    saveCrewLocale("es");
    updateTeammatesState((prev) => ({ ...prev, loaded: true, profiles: [] }));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(CrewHqView, {
          sessions: [],
          onOpenTeammate: vi.fn(),
          onOpenTask: vi.fn(),
        }),
      );
    });
    roots.push({ root, host });
    expect(host.textContent).toContain("Centro de Control");
    expect(host.querySelector("[data-crew-followups]")).not.toBeNull();
    const tabs = [...host.querySelectorAll('[role="tablist"][aria-label="Crew workspace apps"] [role="tab"]')];
    expect(tabs.map(tab=>tab.textContent)).toEqual(["Resumen","Actividad del equipo","Tablas","Biblioteca","Paneles"]);
  });

  it("accepts interactive replies from expanded CrewVisualFrame modal too", () => {
    const onReply = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(CrewVisualFrame, {
          html: "<div>Chart</div>",
          onInteractiveReply: onReply,
        }),
      );
    });
    roots.push({ root, host });
    const expandBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "Expand");
    act(() => {
      expandBtn?.click();
    });
    const iframes = document.querySelectorAll("iframe");
    expect(iframes.length).toBeGreaterThanOrEqual(2);
    expect(iframes[1]?.getAttribute("sandbox")).toBe("allow-scripts");
  });

  it("builds check-script watch gate and rejects path traversal filenames", () => {
    const watch = buildWatchFromForm(
      {
        ...DEFAULT_WATCH_FORM,
        title: "CI script check",
        prompt: "Check failures",
        gateType: "check-script",
        scriptName: "check-ci.sh",
        cwd: "/repo",
      },
      { id: "tm-qa", sessionId: "s-qa" },
    );
    expect(watch.watchGate).toEqual({
      type: "check-script",
      script: "check-ci.sh",
      cwd: "/repo",
    });
    expect(() =>
      buildWatchFromForm(
        {
          ...DEFAULT_WATCH_FORM,
          title: "Bad",
          prompt: "Bad",
          gateType: "check-script",
          scriptName: "../evil.sh",
        },
        { id: "tm-qa", sessionId: "s-qa" },
      ),
    ).toThrow();
  });

  it("pauses Playbook DAG at approval gate and resumes once approved", () => {
    const graph: PlaybookGraph = {
      id: "pb-dag",
      name: "DAG",
      description: "",
      nodes: [
        { id: "n1", kind: "agent", label: "Build", x: 0, y: 0 },
        { id: "gate", kind: "approval", label: "Sign off", x: 100, y: 0 },
      ],
      edges: [{ id: "e1", from: "n1", to: "gate" }],
    };
    const paused = evaluateDagStageRun(graph, "run-99", { n1: "built" });
    expect(paused.waitingApproval.map((n) => n.id)).toEqual(["gate"]);
    approvePlaybookGate("run-99", "gate");
    const resumed = evaluateDagStageRun(graph, "run-99", { n1: "built" });
    expect(resumed.waitingApproval).toHaveLength(0);
    expect(resumed.runnable.map((n) => n.id)).toEqual(["gate"]);
  });

  it("applies custom JSON theme palette variables and clears cleanly", () => {
    applyCustomThemePalette({
      id: "midnight",
      name: "Midnight",
      appearance: "dark",
      colors: {
        canvas: "#0a0a0f",
        surface: "#12121a",
        sidebar: "#0d0d14",
        text: "#f4f4f8",
        textMuted: "#9090a4",
        border: "#222230",
        accent: "#7c6cf6",
      },
    });
    expect(document.documentElement.style.getPropertyValue("--color-accent")).toBe("#7c6cf6");
    applyCustomThemePalette(null);
    expect(document.documentElement.style.getPropertyValue("--color-accent")).toBe("");
  });

  it("parses vibegrid://crew deep links, generates unique duplicate names and injects channel memory", () => {
    expect(parseCrewDeepLink("vibegrid://crew/tm-qa?message=blk-9")).toEqual({
      teammateId: "tm-qa",
      messageId: "blk-9",
    });
    expect(parseCrewDeepLink("https://evil.com")).toBeNull();

    const baseProfile = {
      id: "tm-qa",
      kind: "specialist" as const,
      name: "QA",
      role: "Tester",
      mascot: { shape: "circle" as const, color: "#1a80fa" },
      scope: { projects: "all" as const, paths: [] },
      chatModelSelection: { harness: "codex" as const, model: "gpt-5" },
      autonomy: "auto" as const,
      pinnedSkills: [],
      pinned: false,
      sessionId: "s-qa",
      status: "idle" as const,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      instructions: "Test everything",
      memory: "",
      rules: [],
    };
    const dup = buildDuplicateTeammateDraft(baseProfile, ["QA", "QA Copy"]);
    expect(dup.name).toBe("QA Copy 2");
    expect(exportTeammateTemplateJson(baseProfile)).toContain("vibegrid-teammate-template/v1");

    const prompt = buildWarRoomPromptForTeammate({
      teammate: baseProfile,
      message: "Check release",
      peers: [baseProfile],
      history: [],
      channelName: "release",
      channelMemoryMd: "- Always verify dark mode",
    });
    expect(prompt).toContain("Always verify dark mode");
    expect(prompt).toContain("#release");
  });
});
