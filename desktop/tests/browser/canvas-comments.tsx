// Browser fixture for Design Canvas comments: seeds an unread thread with an
// agent reply and mounts CanvasPane wired to a composer draft session so the
// "Ask agent" flow can be asserted end to end.

import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";
import { applyCanvasWorkSnapshot } from "../../src/features/canvas/model/canvasStore";
import { CanvasPane } from "../../src/features/canvas/ui/CanvasPane";
import { getComposerDraft } from "../../src/features/sessions/model/draftCache";
import { fixtureWork, installCanvasMock } from "./canvas-editor-mock";

const SESSION_ID = "session-comments";
const work = fixtureWork();
work.pages[0].comments = [
  {
    id: "thread-seed",
    frameId: "frame-1",
    layerId: "card",
    x: 150,
    y: 30,
    status: "open",
    createdAt: 1_700_000_200_000,
    updatedAt: 1_700_000_300_000,
    messages: [
      {
        id: "msg-seed-1",
        author: "user",
        text: "Align the card to the grid",
        createdAt: 1_700_000_200_000,
      },
      {
        id: "msg-seed-2",
        author: "agent",
        text: "Updated the card offset",
        createdAt: 1_700_000_300_000,
      },
    ],
  },
];

installCanvasMock(work);
applyCanvasWorkSnapshot(work.id, work, { revision: 1, readOnly: false });
(
  window as unknown as { __getComposerDraft: () => string | undefined }
).__getComposerDraft = () => getComposerDraft(SESSION_ID);

const host = document.getElementById("root");
if (!host) throw new Error("missing #root");

createRoot(host).render(
  <CanvasPane workId={work.id} askAgentSessionId={SESSION_ID} />,
);
