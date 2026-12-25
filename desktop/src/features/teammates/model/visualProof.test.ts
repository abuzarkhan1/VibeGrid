import { describe, expect, it } from "vitest";
import { extractVisualProofFromSession } from "./visualProof";
import type { Session } from "../../sessions/model/session";

describe("visualProof", () => {
  it("extracts before/after screenshot paths from worker tool outputs and image attachments", () => {
    const session = {
      id: "w1",
      blocks: [
        {
          id: "b1",
          role: "tool",
          text: "",
          startedAt: 1000,
          tool: {
            kind: "browser",
            title: "Capture before screenshot",
            detail: "Saved screenshot to /tmp/vibegrid/before-modal.png",
          },
        },
        {
          id: "b2",
          role: "assistant",
          text: "Verified fix visually: /tmp/vibegrid/after-modal.png",
          sentAt: 2000,
        },
      ],
    } as unknown as Session;

    const proofs = extractVisualProofFromSession(session);
    expect(proofs).toHaveLength(2);
    expect(proofs[0]!.kind).toBe("before");
    expect(proofs[0]!.path).toBe("/tmp/vibegrid/before-modal.png");
    expect(proofs[1]!.kind).toBe("after");
    expect(proofs[1]!.path).toBe("/tmp/vibegrid/after-modal.png");
  });
});
