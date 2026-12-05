import { describe, expect, it } from "vitest";
import { parseCheckboxList } from "./markdownTaskList";

describe("parseCheckboxList", () => {
  it("returns the newest contiguous group with at least two items", () => {
    expect(
      parseCheckboxList(
        [
          "- [x] Old one",
          "- [ ] Old two",
          "",
          "The revised plan:",
          "1. [~] New one",
          "2. [ ] New two",
        ].join("\n"),
      ),
    ).toEqual([
      { text: "New one", status: "in_progress" },
      { text: "New two", status: "pending" },
    ]);
  });

  it("keeps the previous valid group when the newest group is a stray checkbox", () => {
    expect(
      parseCheckboxList(
        [
          "- [x] Inspect",
          "- [ ] Implement",
          "",
          "One follow-up:",
          "- [ ] Verify",
        ].join("\n"),
      ),
    ).toEqual([
      { text: "Inspect", status: "completed" },
      { text: "Implement", status: "pending" },
    ]);
  });

  it("ignores fenced and quoted checklists without joining nearby groups", () => {
    expect(
      parseCheckboxList(
        [
          "- [x] Real one",
          "- [ ] Real two",
          "",
          "> - [x] Quoted one",
          "> - [ ] Quoted two",
          "",
          "```markdown",
          "- [x] Fenced one",
          "- [ ] Fenced two",
          "```",
          "- [ ] Stray",
        ].join("\n"),
      ),
    ).toEqual([
      { text: "Real one", status: "completed" },
      { text: "Real two", status: "pending" },
    ]);
  });

  it("returns null when every checklist is fenced, quoted, or singular", () => {
    expect(
      parseCheckboxList(
        [
          "> - [x] Quoted one",
          "> - [ ] Quoted two",
          "",
          "~~~markdown",
          "- [x] Fenced one",
          "- [ ] Fenced two",
          "~~~",
          "",
          "- [ ] Singular",
        ].join("\n"),
      ),
    ).toBeNull();
  });
});
