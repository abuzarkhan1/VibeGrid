// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { newSession, type Session } from "../../sessions/model/session";
import { CREW_LOCALE_OPTIONS, saveCrewLocale, translateCrew } from "../model/crewI18n";
import {
  resetTeammatesStoreForTests,
  updateTeammatesState,
} from "../model/teammatesStore";
import { saveTeammateIntroSeen } from "../model/teammateUiBus";
import type { TeammateProfile } from "../model/types";
import { BrowserTeachBar } from "./BrowserTeachBar";
import { BrowserSecretCard } from "./BrowserSecretCard";
import { BrowserPipPreview } from "./BrowserPipPreview";
import { TeammatesPage } from "./TeammatesPage";

vi.mock("../../sessions/ui/SessionPane", () => ({
  SessionPane: () => null,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: vi.fn(() => false),
  convertFileSrc: vi.fn((path: string) => `asset://local${path}`),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: vi.fn(async () => () => {}),
  }),
}));

let mounted: Array<{ root: Root; host: HTMLDivElement }> = [];

function mount(el: ReactElement): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(el);
  });
  mounted.push({ root, host });
  return host;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function makeProfile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-qa",
    kind: "specialist",
    name: "QA",
    role: "Quality Engineer",
    mascot: { shape: "circle", color: "#10b981" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "claude-sonnet-4-6" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "sess-qa",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function pageProps(sessions: Session[], activeTeammateId: string) {
  return {
    activeTeammateId,
    activeTaskId: null,
    onTaskChange: vi.fn(),
    sessions,
    sessionPaneProps: {} as never,
    onOpenInWorkspace: vi.fn(),
    onStop: vi.fn(),
    onApproval: vi.fn(),
    onQuestionReply: vi.fn(),
    onModelChange: vi.fn(),
    onModelSettingsChange: vi.fn(),
    onSubmit: vi.fn(() => true),
    onDeleteQueuedMessage: vi.fn(),
    onEditQueuedMessage: vi.fn(),
    onResumeQueue: vi.fn(),
    onOpenFile: vi.fn(),
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTeammatesStoreForTests();
  saveTeammateIntroSeen();
  saveCrewLocale("en");
  vi.mocked(isTauri).mockReturnValue(false);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue([]);
  vi.mocked(listen).mockReset();
  vi.mocked(listen).mockResolvedValue(() => {});
  vi.mocked(convertFileSrc).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  for (const item of mounted) {
    act(() => {
      item.root.unmount();
    });
    item.host.remove();
  }
  mounted = [];
  document.body.innerHTML = "";
  resetTeammatesStoreForTests();
  saveCrewLocale("en");
  vi.unstubAllGlobals();
});

describe("BrowserTeachBar, BrowserSecretCard, and BrowserPipPreview", () => {
  it("runs a live recording timer and saves recorded step sequences into teammate recipes", async () => {
    vi.useFakeTimers();
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "teammates_browser_teach_list") return [];
      if (cmd === "teammates_browser_teach_save") {
        const payload = args as { teammateId: string; title: string; stepsJson: string };
        return {
          recipeId: "login-staging",
          teammateId: payload.teammateId,
          title: payload.title,
          stepsJson: payload.stepsJson,
        };
      }
      return [];
    });

    const onSaved = vi.fn();
    const host = mount(createElement(BrowserTeachBar, { teammateId: "tm-qa", onSaved }));

    const titleInput = host.querySelector<HTMLInputElement>('input[aria-label="Teach recipe title"]')!;
    act(() => {
      setInputValue(titleInput, "Login Staging");
    });

    const startBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Log steps"),
    );
    act(() => {
      startBtn?.click();
    });

    const timerEl = host.querySelector("[data-teach-timer]");
    expect(timerEl?.textContent).toBe("00:00");

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(host.querySelector("[data-teach-timer]")?.textContent).toBe("00:03");

    const actionSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Teach step action"]')!;
    const targetInput = host.querySelector<HTMLInputElement>('input[aria-label="Teach step target"]')!;
    const addBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Add step"),
    )!;

    act(() => {
      actionSelect.value = "navigate";
      actionSelect.dispatchEvent(new Event("change", { bubbles: true }));
      setInputValue(targetInput, "https://staging.example.com/login");
    });
    act(() => {
      addBtn.click();
    });

    act(() => {
      actionSelect.value = "click";
      actionSelect.dispatchEvent(new Event("change", { bubbles: true }));
      setInputValue(targetInput, "Sign in");
    });
    act(() => {
      addBtn.click();
    });

    const saveBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Save recipe"),
    )!;
    await act(async () => {
      saveBtn.click();
      await Promise.resolve();
    });

    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_browser_teach_save",
      expect.objectContaining({
        teammateId: "tm-qa",
        title: "Login Staging",
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
    const [savedTitle, savedSteps] = onSaved.mock.calls[0]!;
    expect(savedTitle).toBe("Login Staging");
    expect(savedSteps).toHaveLength(2);
    expect(savedSteps[0]).toMatchObject({
      action: "navigate",
      target: "https://staging.example.com/login",
    });
    expect(savedSteps[1]).toMatchObject({
      action: "click",
      target: "Sign in",
    });
    expect(host.querySelector("[data-teach-timer]")).toBeNull();
  });

  it("BrowserSecretCard displays real host, offers Take over/Resume/Dismiss, and never echoes typed input", () => {
    const onTakeOver = vi.fn();
    const onResumeTeammate = vi.fn();
    const onDismiss = vi.fn();
    const onSubmitMessage = vi.fn();

    const host = mount(
      createElement(BrowserSecretCard, {
        teammateName: "QA",
        siteLabel: "github.com",
        takenOver: false,
        onTakeOver,
        onResumeTeammate,
        onDismiss,
      }),
    );

    expect(host.textContent).toContain("github.com");
    expect(host.querySelectorAll("input, textarea")).toHaveLength(0);

    const card = host.querySelector("[data-browser-secret-card]")!;
    act(() => {
      for (const ch of "s3cr3t-password-2fa-998877") {
        card.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true }));
        card.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
      }
    });
    expect(onSubmitMessage).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("s3cr3t-password-2fa-998877");

    const takeBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Take over",
    );
    const resumeBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Resume teammate",
    );
    const dismissBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Dismiss",
    );
    expect(takeBtn).toBeDefined();
    expect(resumeBtn).toBeDefined();
    expect(dismissBtn).toBeDefined();

    act(() => {
      takeBtn?.click();
      resumeBtn?.click();
      dismissBtn?.click();
    });
    expect(onTakeOver).toHaveBeenCalledTimes(1);
    expect(onResumeTeammate).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);

    for (const option of CREW_LOCALE_OPTIONS) {
      expect(translateCrew("crew.browser.takeOver", undefined, option.value).length).toBeGreaterThan(0);
      expect(translateCrew("crew.browser.resumeTeammate", undefined, option.value).length).toBeGreaterThan(0);
      expect(translateCrew("crew.browser.dismiss", undefined, option.value).length).toBeGreaterThan(0);
      expect(translateCrew("crew.browser.secretTitle", { host: "github.com" }, option.value)).toContain("github.com");
    }
  });

  it("shows BrowserSecretCard on crew-browser-needs-human with real host and auto-dismisses on crew-browser-login-cleared", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    const listeners = new Map<string, (ev: { payload: unknown }) => void>();
    vi.mocked(listen).mockImplementation(async (eventName, cb) => {
      listeners.set(eventName, cb as unknown as (ev: { payload: unknown }) => void);
      return () => {
        listeners.delete(eventName);
      };
    });

    const qa = makeProfile();
    updateTeammatesState((s) => ({ ...s, loaded: true, profiles: [qa] }));
    const sess: Session = { ...newSession("claude", "/repo"), id: "sess-qa" };
    const host = mount(createElement(TeammatesPage, pageProps([sess], qa.id)));

    await act(async () => {
      await Promise.resolve();
    });

    expect(host.querySelector("[data-browser-secret-card]")).toBeNull();

    act(() => {
      listeners.get("crew-browser-needs-human")?.({
        payload: {
          sessionId: "sess-qa",
          paneId: "pane-qa",
          url: "https://accounts.google.com/v3/signin",
          host: "accounts.google.com",
          reason: "sso",
        },
      });
    });

    const card = host.querySelector("[data-browser-secret-card]");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("accounts.google.com");

    act(() => {
      listeners.get("crew-browser-login-cleared")?.({
        payload: { sessionId: "sess-qa", paneId: "pane-qa" },
      });
    });
    expect(host.querySelector("[data-browser-secret-card]")).toBeNull();
  });

  it("polls live PiP thumbnails via crew_browser_pip_capture, cleans up cache on dismiss, and drags within viewport", async () => {
    vi.useFakeTimers();
    vi.mocked(isTauri).mockReturnValue(true);
    let captureCount = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "crew_browser_pip_capture") {
        captureCount += 1;
        return `/tmp/crew-pip-cache/pip-sess-qa.png`;
      }
      if (cmd === "crew_browser_pip_cleanup") return true;
      return [];
    });

    const qa = makeProfile();
    updateTeammatesState((s) => ({ ...s, loaded: true, profiles: [qa] }));
    const sess: Session = {
      ...newSession("claude", "/repo"),
      id: "sess-qa",
      busy: true,
      blocks: [
        {
          id: "blk-browser-1",
          role: "assistant",
          text: "",
          tool: {
            kind: "browser",
            title: "Navigate to staging",
            detail: "https://staging.example.com",
            status: "running",
          },
        },
      ],
    };

    const host = mount(createElement(TeammatesPage, pageProps([sess], qa.id)));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const pip = host.querySelector<HTMLElement>("[data-browser-pip]");
    expect(pip).not.toBeNull();
    expect(captureCount).toBe(1);
    const img = pip?.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toContain("asset://local/tmp/crew-pip-cache/pip-sess-qa.png");

    await act(async () => {
      vi.advanceTimersByTime(1_600);
      await Promise.resolve();
    });
    expect(captureCount).toBeGreaterThanOrEqual(2);

    const handle = pip!.querySelector<HTMLElement>("[data-browser-pip-handle]")!;
    act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { clientX: 400, clientY: 400, bubbles: true }));
      window.dispatchEvent(new PointerEvent("pointermove", { clientX: 300, clientY: 250, bubbles: true }));
      window.dispatchEvent(new PointerEvent("pointerup", { clientX: 300, clientY: 250, bubbles: true }));
    });
    expect(pip!.style.left).not.toBe("");
    expect(pip!.style.top).not.toBe("");

    const countBeforeDismiss = captureCount;
    const closeBtn = pip!.querySelector<HTMLButtonElement>('button[aria-label="Close browser preview"]')!;
    await act(async () => {
      closeBtn.click();
      await Promise.resolve();
    });

    expect(host.querySelector("[data-browser-pip]")).toBeNull();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("crew_browser_pip_cleanup", {
      sessionId: "sess-qa",
    });

    await act(async () => {
      vi.advanceTimersByTime(4_000);
      await Promise.resolve();
    });
    expect(captureCount).toBe(countBeforeDismiss);
  });

  it("BrowserPipPreview falls back to placeholder when screenshot image fails to load", () => {
    const host = mount(
      createElement(BrowserPipPreview, {
        teammateName: "QA",
        url: "https://staging.example.com",
        screenshotSrc: "asset://local/tmp/missing.png",
        onExpand: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    const img = host.querySelector("img")!;
    expect(img).not.toBeNull();
    act(() => {
      img.dispatchEvent(new Event("error"));
    });
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("https://staging.example.com");
  });
});
