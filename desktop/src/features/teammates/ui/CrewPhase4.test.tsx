// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  convertPlaybookToGraph,
  nextRunnableGraphNodes,
  validatePlaybookGraph,
  type PlaybookGraph,
} from "../model/playbookGraph";
import { BUILTIN_PLAYBOOKS } from "../model/playbooks";
import { computeTraceRollup, stepReplayTime, type TraceSpan } from "../model/crewTrace";
import { CrewTraceWaterfall } from "./CrewTraceWaterfall";
import { CrewVisualFrame, parseCrewVisualMessage } from "./CrewVisualFrame";
import { CrewDataTable } from "./CrewDataTable";
import { recommendStarterCrew } from "../model/onboardingPresets";
import { TeammatesIntro } from "./TeammatesIntro";
import { ProviderRuntimeDrawer } from "./ProviderRuntimeDrawer";

let activeRoots: Array<{ root: Root; host: HTMLDivElement }> = [];

function mount(el: ReactElement): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(el);
  });
  activeRoots.push({ root, host });
  return host;
}

afterEach(() => {
  for (const item of activeRoots) {
    act(() => {
      item.root.unmount();
    });
    item.host.remove();
  }
  activeRoots = [];
  document.body.innerHTML = "";
});

describe("Phase 4 Crew upgrades (#10, #17, #18, #22, #29)", () => {
  it("#10 validates DAG cycles, conditional routing and approval gates", () => {
    const graph = convertPlaybookToGraph(BUILTIN_PLAYBOOKS[0]!);
    expect(validatePlaybookGraph(graph).valid).toBe(true);

    const cyclic: PlaybookGraph = {
      id: "cyc",
      name: "Cyclic",
      description: "",
      nodes: [
        { id: "a", kind: "agent", label: "A", x: 0, y: 0 },
        { id: "b", kind: "agent", label: "B", x: 100, y: 0 },
      ],
      edges: [
        { id: "e1", from: "a", to: "b" },
        { id: "e2", from: "b", to: "a" },
      ],
    };
    expect(validatePlaybookGraph(cyclic).valid).toBe(false);

    const branching: PlaybookGraph = {
      id: "br",
      name: "Branching",
      description: "",
      nodes: [
        { id: "cond", kind: "condition", label: "Check", x: 0, y: 0, conditionPattern: 'contains("FAIL")' },
        { id: "dbg", kind: "agent", label: "Debugger", x: 100, y: 0 },
        { id: "gate", kind: "approval", label: "Approve ship", x: 100, y: 80 },
      ],
      edges: [
        { id: "e-true", from: "cond", to: "dbg", branch: "true" },
        { id: "e-false", from: "cond", to: "gate", branch: "false" },
      ],
    };
    const onFail = nextRunnableGraphNodes(branching, {
      completedOutputs: { cond: "Tests FAIL on checkout" },
    });
    expect(onFail.runnable.map((n) => n.id)).toEqual(["dbg"]);
    expect(onFail.skippedIds.has("gate")).toBe(true);

    const onPass = nextRunnableGraphNodes(branching, {
      completedOutputs: { cond: "All tests passed" },
    });
    expect(onPass.waitingApproval.map((n) => n.id)).toEqual(["gate"]);
  });

  it("#17 computes trace rollup, replay steps and renders CrewTraceWaterfall", () => {
    const spans: TraceSpan[] = [
      {
        spanId: "s1",
        rootId: "t1",
        teammateId: "tm-lead",
        kind: "model",
        label: "Plan architecture",
        startedAt: 1000,
        endedAt: 2200,
        inputTokens: 500,
        outputTokens: 200,
        cachedTokens: 100,
        costUsd: 0.01,
        failed: false,
      },
      {
        spanId: "s2",
        rootId: "t1",
        parentSpanId: "s1",
        teammateId: "tm-qa",
        kind: "tool",
        label: "vitest run",
        startedAt: 1500,
        endedAt: 2500,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0.002,
        failed: false,
      },
    ];
    const rollup = computeTraceRollup(spans);
    expect(rollup.totalDurationMs).toBe(1500);
    expect(rollup.totalCostUsd).toBeCloseTo(0.012);
    expect(stepReplayTime(1000, 1000, 2500, 100, 5)).toBe(1500);

    mount(
      createElement(CrewTraceWaterfall, {
        title: "Ship PR",
        spans,
        onClose: () => {},
      }),
    );
    expect(document.querySelector('[data-trace-span="s1"]')).not.toBeNull();
    expect(document.querySelector('[data-trace-span="s2"]')).not.toBeNull();
  });

  it("#18 enforces strict sandbox on CrewVisualFrame and sorts CrewDataTable", () => {
    const host = mount(
      createElement(CrewVisualFrame, {
        html: "<button onclick=\"crewReply('Ship it')\">Ship</button>",
        onInteractiveReply: vi.fn(),
      }),
    );
    const iframe = host.querySelector("iframe");
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(parseCrewVisualMessage({ type: "crew-visual:reply", text: "Ship it" })).toEqual({
      type: "crew-visual:reply",
      text: "Ship it",
    });
    expect(parseCrewVisualMessage({ type: "evil:exec" })).toBeNull();

    const tblHost = mount(
      createElement(CrewDataTable, {
        data: {
          title: "Benchmarks",
          columns: ["Name", "Ms"],
          rows: [
            ["Beta", "40"],
            ["Alpha", "10"],
          ],
        },
      }),
    );
    const sortButtons = tblHost.querySelectorAll("th button");
    act(() => {
      (sortButtons[1] as HTMLButtonElement).click();
    });
    const rows = tblHost.querySelectorAll("tbody tr");
    expect(rows[0]?.textContent).toContain("Alpha");
  });

  it("#29 recommends starter crew and advances 3-step TeammatesIntro onboarding", () => {
    const rec = recommendStarterCrew({
      detectedFolders: ["desktop", "api"],
      goals: ["ship-features", "review-prs"],
    });
    expect(rec.teammates).toContain("Lead");
    expect(rec.teammates).toContain("Frontend");
    expect(rec.teammates).toContain("Security");

    const onClose = vi.fn();
    const onCreate = vi.fn();
    const host = mount(
      createElement(TeammatesIntro, {
        specialists: [],
        onClose,
        onCreate,
      }),
    );
    const clickByText = (label: string) => {
      const btn = [...document.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(label),
      );
      expect(btn).toBeTruthy();
      act(() => {
        btn!.click();
      });
    };
    expect(host.querySelector('[data-crew-onboarding-step="1"]')).not.toBeNull();
    clickByText("Continue");
    expect(host.querySelector('[data-crew-onboarding-step="2"]')).not.toBeNull();
    clickByText("Continue");
    expect(host.querySelector('[data-crew-onboarding-step="3"]')).not.toBeNull();
    clickByText("Launch starter crew");
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("#22 renders ProviderRuntimeDrawer with detected Ollama models and CLI statuses", () => {
    const host = mount(
      createElement(ProviderRuntimeDrawer, {
        initialRuntimes: [
          {
            providerId: "claude",
            label: "Claude Code",
            binary: "claude",
            installed: true,
            version: "1.2.4",
            managedPath: null,
            status: "ready",
          },
          {
            providerId: "codex",
            label: "OpenAI Codex",
            binary: "codex",
            installed: false,
            version: null,
            managedPath: null,
            status: "not-installed",
          },
        ],
        initialLocalServers: [
          {
            id: "ollama",
            label: "Ollama (localhost:11434)",
            baseUrl: "http://127.0.0.1:11434/v1",
            reachable: true,
            models: ["qwen2.5-coder:7b"],
          },
        ],
      }),
    );
    expect(host.textContent).toContain("Ready");
    expect(host.textContent).toContain("Copy install cmd");
    expect(host.textContent).toContain("qwen2.5-coder:7b");
  });
});
