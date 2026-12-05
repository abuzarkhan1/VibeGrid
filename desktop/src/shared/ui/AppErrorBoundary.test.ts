// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { trackRendererFailure } from "../../features/telemetry/telemetry";
vi.mock("../../features/telemetry/telemetry", () => ({ trackRendererFailure: vi.fn() }));

let container: HTMLDivElement;
let root: Root;

function Crash(): never {
  throw new Error("private render detail at /secret/path");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(trackRendererFailure).mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("AppErrorBoundary", () => {
  it("renders a generic recovery action without exposing render diagnostics", async () => {
    const reload = vi.fn();
    await act(async () =>
      root.render(
        createElement(
          AppErrorBoundary,
          { reload },
          createElement(Crash),
        ),
      ),
    );

    expect(container.textContent).toContain("VibeGrid stopped unexpectedly");
    expect(container.textContent).not.toContain("private render detail");
    expect(container.textContent).not.toContain("/secret/path");
    expect(trackRendererFailure).toHaveBeenCalledOnce();
    const button = container.querySelector("button");
    expect(button?.textContent).toBe("Reload");
    await act(async () => button!.click());
    expect(reload).toHaveBeenCalledOnce();
  });
});
