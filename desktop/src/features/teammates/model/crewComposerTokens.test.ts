import { describe, expect, it } from "vitest";
import {
  applyComposerInsertion,
  detectComposerTrigger,
  extractMentionedTeammates,
} from "./crewComposerTokens";
import type { TeammateProfile } from "./types";

function makeProfile(id: string, name: string): TeammateProfile {
  return {
    id,
    kind: "specialist",
    name,
    role: name,
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: "all", paths: [] },
    chatModelSelection: { harness: "codex", model: "gpt-5" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: `s-${id}`,
    status: "idle",
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
    instructions: "",
    memory: "",
    rules: [],
  };
}

describe("crewComposerTokens", () => {
  it("detects @mention trigger at word boundary and ignores emails", () => {
    expect(detectComposerTrigger("ask @fr", 7)).toEqual({
      kind: "@",
      query: "fr",
      start: 4,
      end: 7,
    });
    expect(detectComposerTrigger("mail a@b.com", 12)).toBeNull();
  });

  it("detects /skill trigger at start of line", () => {
    expect(detectComposerTrigger("/rev", 4)).toEqual({
      kind: "/",
      query: "rev",
      start: 0,
      end: 4,
    });
    expect(detectComposerTrigger("hello\n/te", 9)).toEqual({
      kind: "/",
      query: "te",
      start: 6,
      end: 9,
    });
  });

  it("replaces active token cleanly without doubling whitespace", () => {
    const res = applyComposerInsertion(
      "ask @fr to check",
      { kind: "@", query: "fr", start: 4, end: 7 },
      "@Frontend ",
    );
    expect(res).toEqual({ text: "ask @Frontend to check", caret: 13 });

    const atEnd = applyComposerInsertion(
      "ask @fr",
      { kind: "@", query: "fr", start: 4, end: 7 },
      "@Frontend ",
    );
    expect(atEnd).toEqual({ text: "ask @Frontend ", caret: 14 });
  });

  it("extracts mentioned teammates at word boundaries", () => {
    const profiles = [makeProfile("1", "Frontend"), makeProfile("2", "QA")];
    const found = extractMentionedTeammates("Please ask @Frontend and @QA, thanks!", profiles);
    expect(found.map((p) => p.name)).toEqual(["Frontend", "QA"]);
  });
});
