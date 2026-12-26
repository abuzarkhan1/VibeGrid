// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  extractFollowUpsFromText,
  filterDueFollowUps,
  type FollowUpItem,
} from "../model/crewFollowUps";
import { CrewFollowUpsPanel } from "./CrewFollowUpsPanel";
import { BrowserTeachBar } from "./BrowserTeachBar";
import { BrowserSecretCard } from "./BrowserSecretCard";
import { BrowserPipPreview } from "./BrowserPipPreview";
import {
  parseMeetSlashCommand,
  speakTeammateMessage,
  stopSpeaking,
  stripMarkdownForSpeech,
} from "../model/crewSpeech";
import { VoiceRecordingMorph } from "./VoiceRecordingMorph";
import { SpeakingBar } from "./SpeakingBar";
import { CrewIntegrationsModal } from "./CrewIntegrationsModal";
import { CrewSharedTablesView } from "./CrewSharedTablesView";
import { CrewLibraryView } from "./CrewLibraryView";
import { CrewDashboardsView } from "./CrewDashboardsView";

let roots: Array<{ root: Root; host: HTMLDivElement }> = [];

function mount(el: ReactElement): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(el);
  });
  roots.push({ root, host });
  return host;
}

afterEach(() => {
  stopSpeaking();
  for (const item of roots) {
    act(() => {
      item.root.unmount();
    });
    item.host.remove();
  }
  roots = [];
  document.body.innerHTML = "";
});

describe("Phase 5 Crew upgrades (#9, #15, #16, #19, #20)", () => {
  it("#9 extracts follow-ups, filters snoozed/done rows and renders 4-tab CrewFollowUpsPanel", () => {
    const extracted = extractFollowUpsFromText(
      "- Deadline: ship changelog before 5pm\n- I will follow up with QA",
      "tm-lead",
      "msg-1",
    );
    expect(extracted.length).toBe(2);
    expect(extracted[0]?.topic).toBe("deadline");

    const now = 10_000;
    const list: FollowUpItem[] = [
      { ...extracted[0]!, id: "a", status: "open", snoozedUntil: null },
      { ...extracted[1]!, id: "b", status: "open", snoozedUntil: now + 50_000 },
      { ...extracted[1]!, id: "c", status: "done", snoozedUntil: null },
    ];
    expect(filterDueFollowUps(list, now).map((i) => i.id)).toEqual(["a"]);

    const host = mount(
      createElement(CrewFollowUpsPanel, {
        profiles: [],
        initialItems: list,
      }),
    );
    expect(host.querySelectorAll('[role="tab"]').length).toBe(4);
    expect(host.querySelector('[data-followup-id="a"]')).not.toBeNull();
  });

  it("#15 renders BrowserTeachBar, BrowserSecretCard and BrowserPipPreview", () => {
    const onSaved = vi.fn();
    const teachHost = mount(
      createElement(BrowserTeachBar, { teammateId: "tm-qa", onSaved }),
    );
    const recBtn = [...teachHost.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Log steps"),
    );
    act(() => {
      recBtn?.click();
    });
    const targetInput = teachHost.querySelector<HTMLInputElement>(
      'input[aria-label="Teach step target"]',
    );
    act(() => {
      if (targetInput) {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set;
        setter?.call(targetInput, "https://staging.example.com/login");
        targetInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    const addStepBtn = [...teachHost.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Add step"),
    );
    act(() => {
      addStepBtn?.click();
    });
    const stopBtn = [...teachHost.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Save recipe"),
    );
    act(() => {
      stopBtn?.click();
    });
    expect(onSaved).toHaveBeenCalledTimes(1);

    const onTakeOver = vi.fn();
    const secretHost = mount(
      createElement(BrowserSecretCard, {
        teammateName: "QA",
        siteLabel: "staging.example.com",
        takenOver: false,
        onTakeOver,
        onResumeTeammate: vi.fn(),
      }),
    );
    const takeBtn = secretHost.querySelector("button");
    act(() => {
      takeBtn?.click();
    });
    expect(onTakeOver).toHaveBeenCalledTimes(1);

    const pipHost = mount(
      createElement(BrowserPipPreview, {
        teammateName: "QA",
        url: "https://staging.example.com",
        onExpand: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(pipHost.querySelector("[data-browser-pip]")).not.toBeNull();
  });

  it("#16 strips markdown for TTS, parses /meet consent, and renders SpeakingBar + VoiceRecordingMorph", () => {
    const clean = stripMarkdownForSpeech(
      "Check **this** `code` and https://example.com\n```ts\nconst x = 1;\n```",
    );
    expect(clean).not.toContain("https://example.com");
    expect(clean).not.toContain("const x = 1");

    expect(parseMeetSlashCommand("/meet https://meet.google.com/abc-defg-hij")).toEqual({
      action: "join",
      url: "https://meet.google.com/abc-defg-hij",
      requiresConsent: true,
    });
    expect(parseMeetSlashCommand("/meet leave")).toEqual({ action: "leave" });

    const morphHost = mount(
      createElement(VoiceRecordingMorph, {
        phase: "recording",
        level: 0.8,
        elapsedSec: 4,
        onStart: vi.fn(),
        onStop: vi.fn(),
      }),
    );
    expect(morphHost.textContent).toContain("Listening 4s");

    const barHost = mount(createElement(SpeakingBar));
    act(() => {
      speakTeammateMessage({ teammateId: "tm-lead", label: "Lead", text: "Hello crew" });
    });
    expect(barHost.querySelector("[data-crew-speaking-bar]")).not.toBeNull();
    act(() => {
      stopSpeaking();
    });
    expect(barHost.querySelector("[data-crew-speaking-bar]")).toBeNull();
  });

  it("#19 renders CrewIntegrationsModal with MCP ACL, Bridges, Vault and Local API tabs", () => {
    mount(createElement(CrewIntegrationsModal, { profiles: [], onClose: vi.fn() }));
    const modal = document.querySelector("[data-crew-integrations-modal]");
    expect(modal).not.toBeNull();
    expect(modal?.querySelectorAll('[role="tab"]').length).toBe(4);
  });

  it("#20 renders CrewSharedTablesView, CrewLibraryView and sandboxed CrewDashboardsView", () => {
    const tblHost = mount(createElement(CrewSharedTablesView));
    const addBtn = [...tblHost.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add row"),
    );
    const before = tblHost.querySelectorAll("tbody tr").length;
    act(() => {
      addBtn?.click();
    });
    expect(tblHost.querySelectorAll("tbody tr").length).toBe(before + 1);

    const libHost = mount(
      createElement(CrewLibraryView, { tasks: [], onOpenTask: vi.fn() }),
    );
    expect(libHost.querySelector("[data-crew-library-view]")).not.toBeNull();

    const dashHost = mount(
      createElement(CrewDashboardsView, {
        initialDashboards: [
          {
            dashboardId: "d-1",
            title: "CI Health",
            html: "<div>OK</div>",
            ownerTeammateId: "lead",
            updatedAt: 1000,
          },
        ],
      }),
    );
    const iframe = dashHost.querySelector("iframe");
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
  });
});
