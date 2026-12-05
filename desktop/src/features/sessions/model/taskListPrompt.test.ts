import { describe, expect, it } from "vitest";
import { taskListPrompt } from "./taskListPrompt";

describe("taskListPrompt", () => {
  it("names no provider's tool, so every provider can follow it", () => {
    const prompt = taskListPrompt();
    expect(prompt).toContain("todo");
    for (const name of ["TodoWrite", "update_plan", "updateTodos", "todowrite"]) {
      expect(prompt).not.toContain(name);
    }
  });

  it("offers the Markdown checklist when no todo tool exists", () => {
    const prompt = taskListPrompt();
    expect(prompt).toContain("- [ ]");
    expect(prompt).toContain("[~]");
    expect(prompt).toContain("[x]");
  });

  it("asks for a list only when the work has several steps", () => {
    expect(taskListPrompt()).toContain("more than one step");
  });

  it("wraps the directive in its own tag", () => {
    const prompt = taskListPrompt();
    expect(prompt).toMatch(/^<vibegrid_tasks>/);
    expect(prompt).toMatch(/<\/vibegrid_tasks>$/);
  });
});