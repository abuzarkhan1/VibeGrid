// Browser fixture for Design Canvas turn cards: renders two cards with stored
// visual changes and one whose visual lookup fails, with a minimal Tauri mock
// backing `canvas_turn_visual`.

import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { CanvasTurnCards } from "../../src/features/canvas/ui/CanvasTurnCards";
import type { CanvasTurnHistoryCard } from "../../src/features/canvas/model/types";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
(window as unknown as { __canvasCalls: typeof calls }).__canvasCalls = calls;

const PIXEL_TREE = {
  roots: ["card"],
  nodes: [
    {
      type: "element",
      id: "card",
      tag: "div",
      attributes: { style: "width: 100%; height: 100%; background-color: #102030" },
      children: [],
    },
  ],
};

const work = {
  version: 1,
  kind: "work",
  id: "work-fixture",
  title: "Fixture Work",
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_300_000,
  pages: [
    {
      id: "page-1",
      title: "Page 1",
      viewport: { x: 0, y: 0, zoom: 1 },
      comments: [],
      frames: [1, 2, 3, 4, 5].map((n) => ({
        id: `frame-${n}`,
        title: `Frame ${n}`,
        x: (n - 1) * 320,
        y: 0,
        width: 240,
        height: 180,
        revision: 2,
        layers: PIXEL_TREE,
      })),
    },
  ],
};

(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args });
    if (cmd === "canvas_get") {
      return { kind: "work", work, readOnly: false, revision: 1 };
    }
    if (cmd === "canvas_restore_turn") {
      return {
        work,
        revision: 2,
        updatedAt: 1_700_000_400_000,
        previousUpdatedAt: 1_700_000_300_000,
        restoredAt: 1_700_000_400_000,
      };
    }
    if (cmd === "canvas_turn_visual") {
      if (args.historyId === 3) {
        throw { code: "not_found", message: "Turn history not found" };
      }
      return {
        historyId: args.historyId,
        workId: "work-fixture",
        pageId: "page-1",
        changed: true,
        frames: [
          {
            frameId: "frame-1",
            changed: true,
            before: {
              revision: 1,
              sha256: "a".repeat(64),
              width: 1,
              height: 1,
              dataUrl: PIXEL,
            },
            after: {
              revision: 2,
              sha256: "b".repeat(64),
              width: 1,
              height: 1,
              dataUrl: PIXEL,
            },
          },
          {
            frameId: "frame-2",
            changed: false,
            after: {
              revision: 1,
              sha256: "c".repeat(64),
              width: 1,
              height: 1,
              dataUrl: PIXEL,
            },
          },
        ],
      };
    }
    return null;
  },
  transformCallback: () => 0,
  convertFileSrc: (path: string) => path,
};

const cards: CanvasTurnHistoryCard[] = [
  {
    id: 1,
    threadId: "thread-1",
    turnId: "turn-1",
    workId: "work-fixture",
    pageId: "page-1",
    restorable: false,
    createdAt: 1_700_000_000_000,
    visual: {
      changed: true,
      frames: [1, 2, 3, 4, 5].map((n) => ({
        frameId: `frame-${n}`,
        beforeRevision: 1,
        afterRevision: 2,
        changed: true,
      })),
    },
  },
  {
    id: 2,
    threadId: "thread-1",
    turnId: "turn-2",
    workId: "work-fixture",
    pageId: "page-1",
    restorable: true,
    createdAt: 1_700_000_100_000,
    visual: {
      changed: false,
      frames: [
        {
          frameId: "frame-1",
          beforeRevision: 2,
          afterRevision: 3,
          changed: false,
        },
      ],
    },
  },
  {
    id: 3,
    threadId: "thread-1",
    turnId: "turn-3",
    workId: "work-fixture",
    pageId: "page-1",
    restorable: false,
    createdAt: 1_700_000_200_000,
    visual: {
      changed: true,
      frames: [
        {
          frameId: "frame-1",
          beforeRevision: 3,
          afterRevision: 4,
          changed: true,
        },
      ],
    },
  },
];

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

createRoot(host).render(<CanvasTurnCards cards={cards} />);
