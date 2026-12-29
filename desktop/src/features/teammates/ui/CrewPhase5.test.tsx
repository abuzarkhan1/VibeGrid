// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { CREW_LOCALE_OPTIONS, saveCrewLocale, translateCrew } from "../model/crewI18n";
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
import { BridgeSendMenu } from "./BridgeSendMenu";
import { CrewSharedTablesView } from "./CrewSharedTablesView";
import { CrewLibraryView } from "./CrewLibraryView";
import { CrewDashboardsView } from "./CrewDashboardsView";
import type { TeammateProfile } from "../model/types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: vi.fn(() => false),
  convertFileSrc: vi.fn((path: string) => path),
}));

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
  saveCrewLocale("en");
  vi.mocked(isTauri).mockReturnValue(false);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue([]);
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

  it("#19 shows enforcement badges per harness tier and warns only for blocked harnesses", () => {
    const makeProfile = (id: string, name: string, harness: string): TeammateProfile => ({
      id,
      kind: "specialist",
      name,
      role: "Engineer",
      mascot: { shape: "square", color: "#1a80fa" },
      scope: { projects: "all", paths: [] },
      chatModelSelection: { harness, model: "" },
      autonomy: "auto",
      pinnedSkills: [],
      pinned: false,
      sessionId: `sess-${id}`,
      status: "idle",
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      instructions: "",
      memory: "",
      rules: [],
    });
    const profiles = [
      makeProfile("tm-claude", "ClaudeBot", "claude"),
      makeProfile("tm-devin", "DevinBot", "devin"),
      makeProfile("tm-omp", "OmpBot", "omp"),
    ];
    mount(createElement(CrewIntegrationsModal, { profiles, onClose: vi.fn() }));
    const modal = document.querySelector("[data-crew-integrations-modal]")!;
    expect(modal.querySelector('[data-mcp-enforcement-badge="native"]')).not.toBeNull();
    expect(modal.querySelector('[data-mcp-enforcement-badge="isolated-config"]')).not.toBeNull();
    expect(modal.querySelector('[data-mcp-enforcement-badge="blocked"]')).not.toBeNull();

    const firstServerCard = modal.querySelector('[data-mcp-server-card="github"]')!;
    const checkboxes = firstServerCard.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes.length).toBe(3);

    act(() => {
      checkboxes[1]!.click();
    });
    expect(firstServerCard.querySelector('[role="note"]')).toBeNull();

    act(() => {
      checkboxes[2]!.click();
    });
    const note = firstServerCard.querySelector('[role="note"]');
    expect(note).not.toBeNull();
    expect(note?.textContent).toContain("OmpBot");
    expect(note?.textContent).toContain("omp");
    expect(note?.textContent).toContain("opencode");

    for (const option of CREW_LOCALE_OPTIONS) {
      expect(translateCrew("crew.mcp.badge.native", undefined, option.value).length).toBeGreaterThan(0);
      expect(translateCrew("crew.mcp.badge.isolated", undefined, option.value).length).toBeGreaterThan(0);
      expect(translateCrew("crew.mcp.badge.blocked", undefined, option.value).length).toBeGreaterThan(0);
    }
  });

  it("#19 Bridges tab renders event checkboxes, outbound-only badges, Telegram inputs, and sanitized test errors", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "crew_bridges_list") {
        return [
          {
            bridgeId: "bridge-slack",
            platform: "slack",
            label: "Slack Bridge",
            enabled: true,
            targetTeammateId: null,
            webhookRef: "op://Eng/Slack/hook",
            events: ["needs_approval", "task_failed"],
            telegramChatId: null,
            inboundAllowlist: [],
            lastSentAt: 1_700_000_000_000,
            lastError: null,
          },
          {
            bridgeId: "bridge-telegram",
            platform: "telegram",
            label: "Telegram Bridge",
            enabled: true,
            targetTeammateId: null,
            webhookRef: "op://Eng/Telegram/token",
            events: ["task_completed", "needs_approval", "task_failed"],
            telegramChatId: "-10012345",
            inboundAllowlist: ["424242"],
            lastSentAt: null,
            lastError: null,
          },
        ];
      }
      if (cmd === "crew_bridges_send_test") {
        throw new Error("Vault locked — unlock 1Password/Bitwarden CLI and retry");
      }
      return [];
    });

    mount(createElement(CrewIntegrationsModal, { profiles: [], onClose: vi.fn() }));
    await act(async () => {
      await Promise.resolve();
    });

    const bridgesTab = [...document.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Messaging Bridges"),
    ) as HTMLButtonElement | undefined;
    expect(bridgesTab).toBeDefined();
    act(() => {
      bridgesTab?.click();
    });

    const slackCard = document.querySelector('[data-bridge-card="bridge-slack"]');
    const discordCard = document.querySelector('[data-bridge-card="bridge-discord"]');
    const whatsappCard = document.querySelector('[data-bridge-card="bridge-whatsapp"]');
    const telegramCard = document.querySelector('[data-bridge-card="bridge-telegram"]');

    expect(slackCard?.textContent).toContain("Outbound only");
    expect(discordCard?.textContent).toContain("Outbound only");
    expect(whatsappCard?.textContent).toContain("Outbound only");
    expect(telegramCard?.textContent).not.toContain("Outbound only");

    expect(slackCard?.querySelector('[data-bridge-event="task_completed"]')).not.toBeNull();
    expect(slackCard?.querySelector('[data-bridge-event="needs_approval"]')).not.toBeNull();
    expect(slackCard?.querySelector('[data-bridge-event="task_failed"]')).not.toBeNull();

    const chatInput = telegramCard?.querySelector<HTMLInputElement>(
      '[data-bridge-telegram-chat="bridge-telegram"]',
    );
    const allowInput = telegramCard?.querySelector<HTMLInputElement>(
      '[data-bridge-inbound-allowlist="bridge-telegram"]',
    );
    expect(chatInput?.value).toBe("-10012345");
    expect(allowInput?.value).toBe("424242");

    const testBtn = slackCard?.querySelector<HTMLButtonElement>(
      '[data-bridge-send-test="bridge-slack"]',
    );
    expect(testBtn).not.toBeNull();
    await act(async () => {
      testBtn?.click();
      await Promise.resolve();
    });

    expect(vi.mocked(invoke)).toHaveBeenCalledWith("crew_bridges_send_test", {
      bridgeId: "bridge-slack",
    });
    expect(document.body.textContent).toContain(
      "Vault locked — unlock 1Password/Bitwarden CLI and retry",
    );
    expect(
      slackCard?.querySelector('[data-bridge-last-error="bridge-slack"]')?.textContent,
    ).toContain("Vault locked");
  });

  it("#19 BridgeSendMenu sends task summary to enabled bridge and localizes bridge UI strings", async () => {
    saveCrewLocale("es");
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "crew_bridges_list") {
        return [
          {
            bridgeId: "bridge-slack",
            platform: "slack",
            label: "#eng-alerts",
            enabled: true,
            webhookRef: "op://Eng/Slack/hook",
            events: ["task_completed"],
          },
        ];
      }
      if (cmd === "crew_bridges_send_task") {
        return { bridgeId: "bridge-slack", ok: true, sentAt: 1234, error: null };
      }
      return [];
    });

    const host = mount(
      createElement(BridgeSendMenu, {
        task: {
          taskId: "task-42",
          teammateId: "tm-qa",
          targetProjectCwd: "/repo",
          title: "Fix flaky checkout test",
          state: "completed",
          stoppedByUser: false,
          revision: 1,
          createdAt: 1,
          updatedAt: 2,
          resultSummary: "All 12 tests passing.",
        },
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    const sendBtn = host.querySelector<HTMLButtonElement>('[data-send-task-bridge="task-42"]');
    expect(sendBtn?.textContent).toContain("Enviar a #eng-alerts");

    await act(async () => {
      sendBtn?.click();
      await Promise.resolve();
    });

    expect(vi.mocked(invoke)).toHaveBeenCalledWith("crew_bridges_send_task", {
      bridgeId: "bridge-slack",
      taskId: "task-42",
      summary: expect.stringContaining("All 12 tests passing."),
    });
    expect(host.textContent).toContain("Enviado a #eng-alerts");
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
