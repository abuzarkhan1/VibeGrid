import { describe, expect, it } from "vitest";
import {
  buildWarRoomPromptForTeammate,
  routeWarRoomTargets,
} from "./warRoom";
import type { TeammateProfile } from "./types";

function mate(id: string, name: string, kind: "main" | "specialist" = "specialist", status: "idle" | "paused" = "idle"): TeammateProfile {
  return {
    id,
    kind,
    name,
    role: name,
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: "all", paths: [] },
    chatModelSelection: { harness: "codex", model: "gpt-5" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: `s-${id}`,
    status,
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
    instructions: "",
    memory: "",
    rules: [],
  };
}

describe("warRoom", () => {
  it("routes to all explicitly mentioned active teammates in parallel", () => {
    const profiles = [
      mate("lead", "Lead", "main"),
      mate("fe", "Frontend"),
      mate("be", "Backend"),
      mate("qa", "QA", "specialist", "paused"),
    ];
    const targets = routeWarRoomTargets("@Frontend build UI, @Backend build API, @QA check", profiles);
    expect(targets.map((t) => t.id)).toEqual(["fe", "be"]);
  });

  it("falls back to Lead when no teammate is explicitly mentioned", () => {
    const profiles = [mate("lead", "Lead", "main"), mate("fe", "Frontend")];
    const targets = routeWarRoomTargets("Plan the next sprint", profiles);
    expect(targets.map((t) => t.id)).toEqual(["lead"]);
  });

  it("builds a war-room prompt including peer roster and recent history", () => {
    const fe = mate("fe", "Frontend");
    const be = mate("be", "Backend");
    const prompt = buildWarRoomPromptForTeammate({
      teammate: fe,
      message: "Ship checkout modal",
      peers: [fe, be],
      history: [
        {
          id: "m1",
          senderKind: "user",
          senderName: "You",
          text: "Let's start checkout",
          mentionedIds: [],
          createdAt: 1,
        },
      ],
    });
    expect(prompt).toContain("@Backend");
    expect(prompt).toContain("Let's start checkout");
    expect(prompt).toContain("Ship checkout modal");
  });
});
