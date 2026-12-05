// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reportRuntimeError } from "./runtimeDiagnostics";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

describe("runtime diagnostics", () => {
  it("keeps raw diagnostics only in development", () => {
    const error = new Error("secret token at /Users/private/project");
    error.stack = "Error: secret token\n at /Users/private/project/app.tsx:1:2";
    reportRuntimeError("error", error, { mode: "development" });

    const output = document.getElementById("vibegrid-boot-error");
    expect(output?.textContent).toContain("/Users/private/project/app.tsx");
    expect(localStorage.getItem("vibegrid.bootError")).toContain(
      "secret token",
    );
  });

  it("shows a generic recoverable panel without persisting production details", () => {
    const reload = vi.fn();
    const error = new Error("secret token at /Users/private/project");
    error.stack = "Error: secret token\n at /Users/private/project/app.tsx:1:2";
    reportRuntimeError("error", error, { mode: "production", reload });

    expect(document.body.textContent).toContain(
      "VibeGrid stopped unexpectedly",
    );
    expect(document.body.textContent).not.toContain("secret token");
    expect(document.body.textContent).not.toContain("/Users/private/project");
    expect(localStorage.getItem("vibegrid.bootError")).toBeNull();

    const button = Array.from(document.querySelectorAll("button")).find(
      (candidate) => candidate.textContent === "Reload",
    );
    expect(button).toBeDefined();
    button!.click();
    expect(reload).toHaveBeenCalledOnce();
  });
});
