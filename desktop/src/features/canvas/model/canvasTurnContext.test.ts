import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasWork } from "./types";

const api = vi.hoisted(() => ({
  canvasGet: vi.fn(),
  canvasList: vi.fn(),
}));

vi.mock("./canvasApi", () => api);

import {
  buildCanvasToolsNotice,
  buildCanvasTurnContext,
  canvasSelectionForThread,
  clearCanvasSelection,
  rememberCanvasSelection,
} from "./canvasTurnContext";

function work(title = "Landing", id = "work-1"): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id,
    title,
    createdAt: 100,
    updatedAt: 200,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        comments: [],
        frames: [],
      },
    ],
  };
}

beforeEach(() => {
  api.canvasList.mockReset();
  api.canvasGet.mockReset();
  clearCanvasSelection("thread-1");
});

describe("buildCanvasToolsNotice", () => {
  it("names the MCP server and the CLI fallback for providers without MCP", () => {
    const notice = buildCanvasToolsNotice();
    expect(notice).toContain("<vibegrid_canvas_tools>");
    expect(notice).toContain("vibegrid_canvas MCP server");
    expect(notice).toContain("canvas_guide");
    expect(notice).toContain("canvas_delete");
    expect(notice).toContain("VIBEGRID_CANVAS_EXECUTABLE");
    expect(notice).toContain("canvas tools");
    expect(notice).toContain("canvas tool --name NAME");
    expect(notice.trimEnd().endsWith("</vibegrid_canvas_tools>")).toBe(true);
  });
});

describe("buildCanvasTurnContext", () => {
  it("returns null when the thread is not linked to a work", async () => {
    api.canvasList.mockResolvedValue({
      works: [],
      folders: [],
      total: 0,
      unavailableIds: [],
    });
    expect(await buildCanvasTurnContext("thread-1")).toBeNull();
    expect(api.canvasGet).not.toHaveBeenCalled();
  });

  it("returns null when the store is unavailable or the id is empty", async () => {
    expect(await buildCanvasTurnContext("   ")).toBeNull();
    expect(api.canvasList).not.toHaveBeenCalled();
    api.canvasList.mockRejectedValue(new Error("no tauri"));
    expect(await buildCanvasTurnContext("thread-1")).toBeNull();
  });

  it("injects trusted work and page ids with the load-first rule", async () => {
    api.canvasList.mockResolvedValue({
      works: [{ id: "work-1" }],
      folders: [],
      total: 1,
      unavailableIds: [],
    });
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    const context = await buildCanvasTurnContext(" thread-1 ");
    expect(api.canvasList).toHaveBeenCalledWith({
      threadId: "thread-1",
      archived: false,
      limit: 1,
    });
    expect(context).toContain("<vibegrid_canvas>");
    expect(context).toContain('work-1 "Landing"');
    expect(context).toContain("Pages: page-1 (Page 1).");
    expect(context).toContain("canvas_read_layers");
    expect(context).not.toContain("placeholder");
    expect(context).not.toContain("Current selection");
    expect(context?.trimEnd().endsWith("</vibegrid_canvas>")).toBe(true);
  });

  it("nudges a placeholder title and includes a matching selection", async () => {
    api.canvasList.mockResolvedValue({
      works: [{ id: "work-1" }],
      folders: [],
      total: 1,
      unavailableIds: [],
    });
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work("Untitled"),
      readOnly: false,
      revision: 1,
    });
    rememberCanvasSelection({
      threadId: "thread-1",
      workId: "work-1",
      pageId: "page-1",
      frameIds: ["frame-1"],
      layerIds: ["l2", "l3"],
      updatedAt: 10,
    });
    const context = await buildCanvasTurnContext("thread-1");
    expect(context).toContain("placeholder");
    expect(context).toContain(
      "Current selection: page page-1, frames [frame-1], layers [l2, l3].",
    );
    expect(canvasSelectionForThread("thread-1")?.workId).toBe("work-1");
  });

  it("ignores a selection that belongs to another work", async () => {
    api.canvasList.mockResolvedValue({
      works: [{ id: "work-1" }],
      folders: [],
      total: 1,
      unavailableIds: [],
    });
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    rememberCanvasSelection({
      threadId: "thread-1",
      workId: "other-work",
      pageId: "page-1",
      frameIds: [],
      layerIds: [],
      updatedAt: 10,
    });
    const context = await buildCanvasTurnContext("thread-1");
    expect(context).not.toContain("Current selection");
    clearCanvasSelection("thread-1");
    expect(canvasSelectionForThread("thread-1")).toBeUndefined();
  });
});

it("grounds an explicit mention in its routes, style and missing states ahead of a stale selection", async () => {
  const shop = work();
  const page = shop.pages[0];
  page.frames = [
    "Cart",
    "Checkout summary",
    "Receipt",
    "Checkout summary · Declined",
  ].map((title, i) => ({
    id: String(i),
    title,
    width: 390,
    height: 800,
    x: 0,
    y: 0,
    revision: 2,
    layers: {
      roots: ["button"],
      nodes: [
        {
          id: "button",
          type: "element",
          tag: "button",
          attributes: {
            "data-name": [
              "Pay → Checkout summary",
              "Submit → Receipt",
              "Back",
              "Retry",
            ][i],
            style: "color:#123456;gap:8px",
          },
        },
      ],
    },
  }));
  api.canvasList.mockResolvedValue({ works: [{ id: shop.id }] });
  api.canvasGet.mockResolvedValue({ work: shop });
  const context = await buildCanvasTurnContext(
    "thread-1",
    '@canvas:"Checkout summary" redesign',
  );
  expect(context).toContain('"source":"Cart"');
  expect(context).toContain('"destination":"Receipt"');
  expect(context).toContain("#123456");
  expect(context).toContain("Processing");
  expect(context).not.toContain('"Declined"');
  expect(context).toContain("editable alternative");
});

it("directs the agent to inspect project dependencies for a file in a new chat", async () => {
  api.canvasList.mockResolvedValue({ works: [] });
  const context = await buildCanvasTurnContext(
    "thread-1",
    "@canvas:src/pages/Account%20Details.tsx redesign",
  );
  expect(context).toContain("src/pages/Account Details.tsx");
  expect(context).toContain("route definitions");
  expect(context).toContain("Never modify project files");
});

it("extracts project route and styling signals without sending file contents", async () => {
  const { sourceSignals } = await import("./canvasSource");
  const hints = sourceSignals(
    `import Panel from './Panel'; const text='private'; return <Panel disabled={isLoading} className="bg-primary"><Link to="/receipt">Continue</Link></Panel>`,
  );
  expect(hints.destinations).toEqual(["/receipt"]);
  expect(hints.imports).toEqual(["./Panel"]);
  expect(hints.colors).toContain("bg-primary");
  expect(hints.states).toContain("isLoading");
  expect(JSON.stringify(hints)).not.toContain("private");
});

it("extracts reusable style signals from a project stylesheet", async () => {
  const { sourceSignals } = await import("./canvasSource");
  const hints = sourceSignals(
    ".card { font-size: 20px; padding: 8px 16px; border-radius: 1rem; box-shadow: 0 1px 3px #000; transition: opacity 200ms; }",
  );
  expect(hints.spacing).toContain("padding: 8px 16px");
  expect(hints.typography).toContain("font-size: 20px");
  expect(hints.radii).toContain("border-radius: 1rem");
  expect(hints.shadows).toContain("box-shadow: 0 1px 3px #000");
  expect(hints.motion).toContain("transition: opacity 200ms");
});
