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

function renderComposer(
  root: Root,
  props: {
    prediction?: string | null;
    initialDraft?: string;
    busy?: boolean;
    onPredictionAccepted?: () => void;
    onPredictionDismissed?: () => void;
    onPredictionVisibilityChange?: (visible: boolean) => void;
  } = {},
) {
  return root.render(
    createElement(Composer, {
      focused: true,
      harness: "claude",
      model: "claude-sonnet",
      runtimeMode: "supervised",
      executionCwd: "/repo",
      onSubmit: () => {},
      onFocus: () => {},
      onCwdChange: () => {},
      onModelChange: () => {},
      onRuntimeModeChange: () => {},
      ...props,
    }),
  );
}

describe("Composer predictions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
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

  function textarea(): HTMLTextAreaElement {
    const field = container.querySelector("textarea");
    if (!field) throw new Error("composer textarea missing");
    return field;
  }

  function ghost(): HTMLElement | null {
    return container.querySelector('[data-testid="composer-prediction"]');
  }

  it("draws the suggestion as ghost text and hides the placeholder", async () => {
    await act(async () => renderComposer(root, { prediction: "Commit it and open a PR." }));
    expect(ghost()?.textContent).toContain("Commit it and open a PR.");
    expect(ghost()?.textContent).toContain("Tab");
    expect(textarea().getAttribute("placeholder")).toBe("");
  });

  it("shows no ghost without a suggestion", async () => {
    await act(async () => renderComposer(root));
    expect(ghost()).toBeNull();
  });

  it("hides the ghost while a draft is typed", async () => {
    await act(async () => renderComposer(root, { prediction: "Commit it.", initialDraft: "hi" }));
    expect(ghost()).toBeNull();
  });

  it("Tab takes the suggestion as an editable draft", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, { prediction: "Commit it.", onPredictionAccepted: accepted }),
    );

    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });

    expect(textarea().value).toBe("Commit it.");
    expect(accepted).toHaveBeenCalledTimes(1);
    expect(ghost()).toBeNull();
  });

  it("Right Arrow takes the suggestion too, Enter never does", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, { prediction: "Commit it.", onPredictionAccepted: accepted }),
    );

    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    expect(textarea().value).toBe("");
    expect(accepted).not.toHaveBeenCalled();

    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
    });
    expect(textarea().value).toBe("Commit it.");
    expect(accepted).toHaveBeenCalledTimes(1);
  });

  it("Escape dismisses the suggestion and a rapid Tab cannot take the stale ghost", async () => {
    const accepted = vi.fn();
    const dismissed = vi.fn();
    await act(async () =>
      renderComposer(root, {
        prediction: "Commit it.",
        onPredictionAccepted: accepted,
        onPredictionDismissed: dismissed,
      }),
    );

    await act(async () => {
      const field = textarea();
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(escape);
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
      expect(escape.defaultPrevented).toBe(true);
    });

    expect(ghost()).toBeNull();
    expect(textarea().value).toBe("");
    expect(accepted).not.toHaveBeenCalled();
    expect(dismissed).toHaveBeenCalledTimes(1);
  });

  it("Escape without a suggestion leaves the key to the rest of the app", async () => {
    const dismissed = vi.fn();
    await act(async () => renderComposer(root, { onPredictionDismissed: dismissed }));

    let escape: KeyboardEvent | null = null;
    await act(async () => {
      escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      textarea().dispatchEvent(escape);
    });
    expect(escape!.defaultPrevented).toBe(false);
    expect(dismissed).not.toHaveBeenCalled();
  });

  it("typing over the ghost dismisses it, and clearing the draft does not bring it back", async () => {
    const accepted = vi.fn();
    const dismissed = vi.fn();
    await act(async () =>
      renderComposer(root, {
        prediction: "Commit it.",
        onPredictionAccepted: accepted,
        onPredictionDismissed: dismissed,
      }),
    );

    await act(async () => {
      const field = textarea();
      field.value = "A different draft";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(dismissed).toHaveBeenCalledTimes(1);
    expect(ghost()).toBeNull();

    await act(async () => {
      const field = textarea();
      field.value = "";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(dismissed).toHaveBeenCalledTimes(1);
    expect(accepted).not.toHaveBeenCalled();
    expect(ghost()).toBeNull();
    expect(textarea().value).toBe("");
  });

  it("rapid accept keys take the suggestion once without duplicating it", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, { prediction: "Commit it.", onPredictionAccepted: accepted }),
    );

    await act(async () => {
      const field = textarea();
      for (const key of ["Tab", "Tab", "ArrowRight"]) {
        field.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        );
      }
    });

    expect(textarea().value).toBe("Commit it.");
    expect(textarea().selectionStart).toBe("Commit it.".length);
    expect(accepted).toHaveBeenCalledTimes(1);
    expect(ghost()).toBeNull();
  });

  it("does not take an accepted suggestion again after the draft is cleared", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, { prediction: "Commit it.", onPredictionAccepted: accepted }),
    );

    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
    });
    expect(textarea().value).toBe("Commit it.");

    await act(async () => {
      const field = textarea();
      field.value = "";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(ghost()).toBeNull();
    expect(accepted).toHaveBeenCalledTimes(1);
  });

  it("shows the next suggestion after the previous one was dismissed", async () => {
    await act(async () =>
      renderComposer(root, { prediction: "Commit it.", onPredictionDismissed: () => {} }),
    );
    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(ghost()).toBeNull();

    await act(async () => renderComposer(root, { prediction: "Run the tests." }));
    expect(ghost()?.textContent).toContain("Run the tests.");
  });

  it("never takes a ghost that is hidden by a live turn", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, {
        prediction: "Commit it.",
        busy: true,
        onPredictionAccepted: accepted,
      }),
    );
    expect(ghost()).toBeNull();

    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(textarea().value).toBe("");
    expect(accepted).not.toHaveBeenCalled();
  });

  it("leaves accept keys with a modifier to their own meaning", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, { prediction: "Commit it.", onPredictionAccepted: accepted }),
    );

    for (const init of [
      { key: "Tab", shiftKey: true },
      { key: "Tab", metaKey: true },
      { key: "Tab", altKey: true },
      { key: "Tab", ctrlKey: true },
      { key: "ArrowRight", shiftKey: true },
      { key: "ArrowRight", metaKey: true },
      { key: "ArrowRight", altKey: true },
      { key: "ArrowRight", ctrlKey: true },
    ]) {
      await act(async () => {
        textarea().dispatchEvent(
          new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }),
        );
      });
      expect(textarea().value, JSON.stringify(init)).toBe("");
      expect(accepted, JSON.stringify(init)).not.toHaveBeenCalled();
    }
  });

  it("checks the live prediction at key time, not the rendered prop", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, {
        prediction: "Commit it.",
        readPrediction: () => null,
        onPredictionAccepted: accepted,
      }),
    );

    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(textarea().value).toBe("");
    expect(accepted).not.toHaveBeenCalled();
  });

  it("rejects a suggestion whose store entry is no longer ready", async () => {
    const accepted = vi.fn();
    await act(async () =>
      renderComposer(root, {
        prediction: "Commit it.",
        readPrediction: () => ({ key: "turn-1", suggestion: "Commit it." }),
        readPredictionEntry: () => ({ status: "done" }),
        onPredictionAccepted: accepted,
      }),
    );

    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(textarea().value).toBe("");
    expect(accepted).not.toHaveBeenCalled();
  });

  it("reports whether the ghost could show to the owner", async () => {
    const visibility = vi.fn();
    await act(async () =>
      renderComposer(root, {
        prediction: "Commit it.",
        onPredictionVisibilityChange: visibility,
      }),
    );
    expect(visibility).toHaveBeenLastCalledWith(true);

    await act(async () => {
      textarea().value = "typing";
      textarea().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(visibility).toHaveBeenLastCalledWith(false);
  });

  it("reports an askable composer before any suggestion exists", async () => {
    const visibility = vi.fn();
    await act(async () =>
      renderComposer(root, { onPredictionVisibilityChange: visibility }),
    );
    expect(visibility).toHaveBeenLastCalledWith(true);

    await act(async () =>
      renderComposer(root, {
        prediction: "Commit it.",
        onPredictionVisibilityChange: visibility,
      }),
    );
    expect(visibility).toHaveBeenLastCalledWith(true);
  });
});
