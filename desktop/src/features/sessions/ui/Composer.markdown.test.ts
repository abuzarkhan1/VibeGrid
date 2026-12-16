// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mcpInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...original,
    invoke: (command: string, args?: unknown) =>
      command === "mcp_discover" || command === "claude_mcp_list"
        ? mcpInvoke(command, args)
        : original.invoke(command, args),
  };
});
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("../../source-control/hooks/useProjectBranches", () => ({
  useProjectBranchesState: () => ({
    branches: { current: "main", detached: false, branches: [] },
    settled: true,
  }),
}));

import { Composer } from "./Composer";
import { clearMcpSettingsCache } from "../../settings/model/mcpSettingsCache";

describe("Composer markdown styling", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    clearMcpSettingsCache();
    mcpInvoke.mockReset();
    mcpInvoke.mockResolvedValue([]);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function renderComposer(initialDraft: string) {
    await act(async () =>
      root.render(
        createElement(Composer, {
          focused: true,
          harness: "claude",
          model: "claude-sonnet",
          runtimeMode: "supervised",
          executionCwd: "/repo",
          initialDraft,
          onSubmit: () => {},
          onFocus: () => {},
          onCwdChange: () => {},
          onModelChange: () => {},
          onRuntimeModeChange: () => {},
        }),
      ),
    );
  }

  function highlight(): HTMLElement {
    const layer = container.querySelector<HTMLElement>(".composer-highlight");
    if (!layer) throw new Error("composer highlight layer missing");
    return layer;
  }

  function texts(selector: string): string[] {
    return [...highlight().querySelectorAll(selector)].map(
      (node) => node.textContent ?? "",
    );
  }

  it("styles markdown runs and keeps the overlay text identical to the draft", async () => {
    const draft = [
      "# Ship it",
      "",
      "Please **bold** and `npm test` then [docs](https://x.y)",
      "> quoted @file",
      "- [x] done",
      "```ts",
      "const a = 1;",
      "```",
      "---",
    ].join("\n");
    await renderComposer(draft);
    expect(highlight().textContent).toBe(draft);
    expect(texts(".composer-md-heading-marker")).toEqual(["#"]);
    expect(texts(".composer-md-heading")).toEqual(["Ship it"]);
    expect(texts(".composer-md-bold")).toEqual(["bold"]);
    expect(texts(".composer-md-code")).toEqual(["npm test"]);
    expect(texts(".composer-md-link-label")).toEqual(["docs"]);
    expect(texts(".composer-md-link-url")).toEqual(["https://x.y"]);
    expect(texts(".composer-md-quote")).toEqual(["quoted @file"]);
    expect(texts(".composer-md-list-marker")).toEqual(["-", "[x]"]);
    expect(texts(".composer-md-code-lang")).toEqual(["ts"]);
    expect(texts(".composer-md-fence-line")).toEqual(["const a = 1;"]);
    expect(texts(".composer-md-hr")).toEqual(["---"]);
    // Quoted text stays literal: no mention token styling inside the quote.
    expect(highlight().querySelector(".composer-md-quote .text-mention")).toBeNull();
  });

  it("keeps a leading mode command styled and styles the prose after it", async () => {
    const draft = "/plan # Ship it\n**bold**";
    await renderComposer(draft);
    expect(highlight().textContent).toBe(draft);
    expect(container.querySelector(".composer-mode-shimmer")?.textContent).toBe(
      "plan",
    );
    expect(texts(".composer-md-heading")).toEqual(["Ship it"]);
    expect(texts(".composer-md-bold")).toEqual(["bold"]);
  });

  it("restyles as the draft changes while typing", async () => {
    await renderComposer("plain text");
    expect(highlight().querySelector(".composer-md-bold")).toBeNull();
    const textarea = container.querySelector("textarea")!;
    await act(async () => {
      textarea.value = "## Title with **bold** and *soft*";
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(highlight().textContent).toBe(textarea.value);
    expect(texts(".composer-md-heading-marker")).toEqual(["##"]);
    expect(texts(".composer-md-heading")).toEqual(["Title with ", " and "]);
    expect(texts(".composer-md-bold")).toEqual(["bold"]);
    expect(texts(".composer-md-italic")).toEqual(["soft"]);
  });
});
