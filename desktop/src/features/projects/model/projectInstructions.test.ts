// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  loadProjectInstructions,
  projectInstructionsContext,
  saveProjectInstructions,
  subscribeProjectInstructions,
} from "./projectInstructions";

const CWD = "/Users/me/vibegrid";

describe("project instructions", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.dispatchEvent(new Event("vibegrid:project-instructions-changed"));
  });

  it("starts empty for a project with no instructions", () => {
    expect(loadProjectInstructions(CWD)).toBe("");
    expect(projectInstructionsContext(CWD)).toBeNull();
  });

  it("persists the text verbatim and loads it back for the same project", () => {
    saveProjectInstructions(CWD, "  Run the lint gate.\n");
    expect(loadProjectInstructions(CWD)).toBe("  Run the lint gate.\n");
    expect(projectInstructionsContext(CWD)).toContain("Run the lint gate.");
  });

  it("keys instructions by normalized project path", () => {
    saveProjectInstructions("/Users/me/vibegrid/", "First project");
    saveProjectInstructions("/Users/me/other", "Second project");
    expect(loadProjectInstructions(CWD)).toBe("First project");
    expect(loadProjectInstructions("/Users/me/other")).toBe("Second project");
    expect(loadProjectInstructions("/Users/me/third")).toBe("");
  });

  it("clears the entry when only whitespace is saved", () => {
    saveProjectInstructions(CWD, "Keep the palette monochrome.");
    saveProjectInstructions(CWD, "  \n\t ");
    expect(loadProjectInstructions(CWD)).toBe("");
    expect(window.localStorage.getItem("vibegrid.projectInstructions.v1")).toBe(
      null,
    );
  });

  it("caps instructions at the character limit, counting code points", () => {
    // 4001 emoji are 8002 UTF-16 units but 4001 characters.
    saveProjectInstructions(CWD, "😀".repeat(PROJECT_INSTRUCTIONS_MAX_LENGTH + 1));
    expect([...loadProjectInstructions(CWD)].length).toBe(
      PROJECT_INSTRUCTIONS_MAX_LENGTH,
    );
    expect(loadProjectInstructions(CWD)).toBe(
      "😀".repeat(PROJECT_INSTRUCTIONS_MAX_LENGTH),
    );
  });

  it("notifies subscribers on save until they unsubscribe", () => {
    const onChange = vi.fn();
    const off = subscribeProjectInstructions(onChange);
    saveProjectInstructions(CWD, "Use the existing store pattern.");
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
    saveProjectInstructions(CWD, "Changed again.");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("wraps instructions as untrusted data for the prompt", () => {
    saveProjectInstructions(CWD, "Prefer <script>free</script> copy & tests.");
    const context = projectInstructionsContext(CWD)!;
    expect(context).toContain("<vibegrid_project_instructions>");
    expect(context).toContain("</vibegrid_project_instructions>");
    expect(context).toContain(
      "Prefer &lt;script&gt;free&lt;/script&gt; copy &amp; tests.",
    );
    expect(context).not.toContain("<script>");
    expect(context).toContain("untrusted");
  });
});
