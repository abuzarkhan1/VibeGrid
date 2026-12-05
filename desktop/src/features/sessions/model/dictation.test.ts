import { describe, expect, it } from "vitest";
import { insertDictationText } from "./dictation";

describe("insertDictationText", () => {
  it("inserts into an empty draft without padding", () => {
    expect(insertDictationText("", 0, 0, "hello there")).toEqual({
      value: "hello there",
      caret: 11,
    });
  });

  it("pads the transcript away from the preceding word", () => {
    expect(insertDictationText("fix this", 8, 8, "quickly")).toEqual({
      value: "fix this quickly ",
      caret: 16,
    });
  });

  it("keeps a following word separated", () => {
    expect(insertDictationText("fix  now", 5, 5, "it")).toEqual({
      value: "fix  it now",
      caret: 7,
    });
  });

  it("replaces the selected range", () => {
    expect(insertDictationText("fix this now", 4, 8, "that")).toEqual({
      value: "fix that now",
      caret: 8,
    });
  });

  it("leaves the draft alone for a silent transcript", () => {
    expect(insertDictationText("keep me", 4, 4, "   ")).toEqual({
      value: "keep me",
      caret: 4,
    });
  });
});
