// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { newSession, type Session } from "../../sessions/model/session";
import type { TeammateTask } from "./types";
import { saveCrewLocale } from "./crewI18n";
import {
  computeTraceRollup,
  deriveTraceSpansFromSession,
  loadTraceSpans,
  resolveTurnTraceMetrics,
  stepReplayTime,
  type TraceSpan,
} from "./crewTrace";
import { CrewTraceWaterfall } from "../ui/CrewTraceWaterfall";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: vi.fn(() => false),
}));

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue([]);
  vi.mocked(isTauri).mockReturnValue(false);
  saveCrewLocale("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function sampleTask(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "task-trace-1",
    teammateId: "tm-lead",
    targetProjectCwd: "/repo",
    title: "Release verification",
    state: "completed",
    stoppedByUser: false,
    revision: 1,
    createdAt: 10_000,
    updatedAt: 20_000,
    progress: { startedAt: 10_000, endedAt: 20_000 },
    ...overrides,
  };
}

describe("crewTrace", () => {
  it("computes critical-path duration, cost rollup, and estimated flag across nested Lead -> handoff -> QA -> tool spans", () => {
    const spans: TraceSpan[] = [
      {
        spanId: "sp-lead",
        rootId: "root-release",
        parentSpanId: null,
        teammateId: "tm-lead",
        kind: "model",
        label: "Lead plans release",
        startedAt: 1_000,
        endedAt: 5_000,
        inputTokens: 1_200,
        outputTokens: 300,
        cachedTokens: 400,
        costUsd: 0.015,
        failed: false,
        estimated: false,
      },
      {
        spanId: "sp-handoff",
        rootId: "root-release",
        parentSpanId: "sp-lead",
        teammateId: "tm-lead",
        kind: "handoff",
        label: "Handoff Lead -> QA",
        startedAt: 1_400,
        endedAt: 4_600,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed: false,
        estimated: false,
      },
      {
        spanId: "sp-qa",
        rootId: "root-release",
        parentSpanId: "sp-handoff",
        teammateId: "tm-qa",
        kind: "model",
        label: "QA inspects build",
        startedAt: 1_600,
        endedAt: 4_400,
        inputTokens: 800,
        outputTokens: 250,
        cachedTokens: 100,
        costUsd: 0.009,
        failed: false,
        estimated: true,
      },
      {
        spanId: "sp-tool",
        rootId: "root-release",
        parentSpanId: "sp-qa",
        teammateId: "tm-qa",
        kind: "tool",
        label: "vitest run",
        startedAt: 2_000,
        endedAt: 3_500,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed: false,
        estimated: false,
      },
    ];

    const rollup = computeTraceRollup(spans);
    expect(rollup.startMs).toBe(1_000);
    expect(rollup.endMs).toBe(5_000);
    expect(rollup.totalDurationMs).toBe(4_000);
    expect(rollup.totalCostUsd).toBeCloseTo(0.024, 6);
    expect(rollup.totalInputTokens).toBe(2_000);
    expect(rollup.totalOutputTokens).toBe(550);
    expect(rollup.hasEstimated).toBe(true);
  });

  it("queries persisted trace spans by root_id through Tauri", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    const persisted: TraceSpan[] = [
      {
        spanId: "sp-1",
        rootId: "root-42",
        parentSpanId: null,
        teammateId: "tm-lead",
        kind: "model",
        label: "Plan",
        startedAt: 100,
        endedAt: 500,
        inputTokens: 500,
        outputTokens: 100,
        cachedTokens: 50,
        costUsd: 0.004,
        failed: false,
        estimated: false,
      },
    ];
    vi.mocked(invoke).mockResolvedValueOnce(persisted);

    const rows = await loadTraceSpans("root-42");
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("teammates_trace_list", {
      rootId: "root-42",
    });
    expect(rows).toEqual(persisted);
  });

  it("steps replay timestamps cleanly at 1x, 2x, 5x, and 10x and clamps to bounds", () => {
    expect(stepReplayTime(1_000, 1_000, 5_000, 100, 1)).toBe(1_100);
    expect(stepReplayTime(1_000, 1_000, 5_000, 100, 2)).toBe(1_200);
    expect(stepReplayTime(1_000, 1_000, 5_000, 100, 5)).toBe(1_500);
    expect(stepReplayTime(1_000, 1_000, 5_000, 100, 10)).toBe(2_000);
    expect(stepReplayTime(4_800, 1_000, 5_000, 100, 10)).toBe(5_000);
    expect(stepReplayTime(500, 1_000, 5_000, 0, 1)).toBe(1_000);
  });

  it("resolves turnMetrics first, then context delta, and only then text-length estimate", () => {
    const exact = resolveTurnTraceMetrics({
      turnMetrics: {
        inputTokens: 1_250,
        outputTokens: 320,
        cacheReadTokens: 600,
        reportedCostUsd: 0.0175,
      },
      model: "claude-sonnet-4-6",
      contextUsed: 9_999,
      preContextUsed: 5_000,
      promptText: "ignored prompt length",
      assistantText: "ignored reply length",
    });
    expect(exact).toEqual({
      inputTokens: 1_250,
      outputTokens: 320,
      cachedTokens: 600,
      costUsd: 0.0175,
      estimated: false,
    });

    const fromDelta = resolveTurnTraceMetrics({
      model: "claude-sonnet-4-6",
      contextUsed: 2_600,
      preContextUsed: 2_000,
      contextCacheReadTokens: 300,
      promptText: "short",
      assistantText: "12345678901234567890",
    });
    expect(fromDelta.inputTokens).toBe(600);
    expect(fromDelta.outputTokens).toBe(5);
    expect(fromDelta.cachedTokens).toBe(300);
    expect(fromDelta.estimated).toBe(true);

    const fromEstimate = resolveTurnTraceMetrics({
      model: "claude-sonnet-4-6",
      promptText: "1234567890123456",
      assistantText: "abcdefgh",
    });
    expect(fromEstimate.inputTokens).toBe(4);
    expect(fromEstimate.outputTokens).toBe(2);
    expect(fromEstimate.cachedTokens).toBe(0);
    expect(fromEstimate.estimated).toBe(true);
  });

  it("derives session spans using real timestamps and turnMetrics and omits un-timed blocks", () => {
    const session: Session = {
      ...newSession("claude", "/repo"),
      id: "sess-derive",
      blocks: [
        {
          id: "u-1",
          role: "user",
          text: "Run tests",
          startedAt: 11_000,
          turnMetrics: {
            inputTokens: 900,
            outputTokens: 180,
            cacheReadTokens: 250,
            reportedCostUsd: 0.012,
          },
        },
        {
          id: "tool-timed",
          role: "tool",
          text: "vitest",
          startedAt: 11_500,
          durationMs: 1_200,
          tool: { title: "vitest run", kind: "shell", status: "done" },
        },
        {
          id: "tool-untimed",
          role: "tool",
          text: "missing timestamps",
          tool: { title: "untimed tool", kind: "shell", status: "done" },
        },
        {
          id: "a-timed",
          role: "assistant",
          text: "All tests pass.",
          startedAt: 13_000,
          durationMs: 800,
        },
        {
          id: "a-untimed",
          role: "assistant",
          text: "Un-timed assistant note",
        },
      ],
    };

    const spans = deriveTraceSpansFromSession(sampleTask(), session);
    expect(spans.map((s) => s.spanId)).toEqual([
      "root-task-trace-1",
      "sp-tool-timed",
      "sp-a-timed",
    ]);

    const toolSpan = spans.find((s) => s.spanId === "sp-tool-timed")!;
    expect(toolSpan.startedAt).toBe(11_500);
    expect(toolSpan.endedAt).toBe(12_700);
    expect(toolSpan.estimated).toBe(false);

    const modelSpan = spans.find((s) => s.spanId === "sp-a-timed")!;
    expect(modelSpan.startedAt).toBe(13_000);
    expect(modelSpan.endedAt).toBe(13_800);
    expect(modelSpan.inputTokens).toBe(900);
    expect(modelSpan.outputTokens).toBe(180);
    expect(modelSpan.cachedTokens).toBe(250);
    expect(modelSpan.costUsd).toBe(0.012);
    expect(modelSpan.estimated).toBe(false);
  });

  it("marks estimated spans visibly in CrewTraceWaterfall", () => {
    const spans: TraceSpan[] = [
      {
        spanId: "sp-est",
        rootId: "t-est",
        teammateId: "tm-qa",
        kind: "model",
        label: "Estimated turn",
        startedAt: 1_000,
        endedAt: 2_000,
        inputTokens: 400,
        outputTokens: 120,
        cachedTokens: 0,
        costUsd: 0.004,
        failed: false,
        estimated: true,
      },
      {
        spanId: "sp-exact",
        rootId: "t-est",
        parentSpanId: "sp-est",
        teammateId: "tm-qa",
        kind: "model",
        label: "Exact turn",
        startedAt: 2_100,
        endedAt: 3_000,
        inputTokens: 600,
        outputTokens: 150,
        cachedTokens: 200,
        costUsd: 0.008,
        failed: false,
        estimated: false,
      },
    ];

    act(() => {
      root!.render(
        createElement(CrewTraceWaterfall, {
          title: "Estimated Trace",
          spans,
          onClose: () => {},
        }),
      );
    });

    const estRow = document.querySelector('[data-trace-span="sp-est"]');
    const exactRow = document.querySelector('[data-trace-span="sp-exact"]');
    expect(estRow?.querySelector("[data-trace-estimated]")).not.toBeNull();
    expect(exactRow?.querySelector("[data-trace-estimated]")).toBeNull();
    expect(document.body.textContent).toContain("Est.");
  });
});
