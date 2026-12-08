// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../inbox/model/githubTasks", async (original) => ({
  ...(await original<typeof import("../../inbox/model/githubTasks")>()),
  githubPrAction: vi.fn(),
}));

import {
  githubPrAction,
  type GithubWorkItem,
  type InboxItem,
} from "../../inbox/model/githubTasks";
import { GithubPrActions } from "../../inbox/ui/InboxDetail";

let container: HTMLDivElement;
let root: Root;

function pr(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    kind: "pr",
    title: "Ship the new inbox",
    url: "https://github.com/acme/web/pull/42",
    state: "open",
    updatedAt: "2026-09-16T08:00:00Z",
    labels: [],
    assignees: [],
    draft: false,
    repo: "acme/web",
    number: 42,
    projectPath: "/tmp/web",
    provider: "github",
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.mocked(githubPrAction).mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body
    .querySelectorAll("[data-popover-side]")
    .forEach((element) => element.remove());
  vi.unstubAllGlobals();
});

describe("GitHub pull request actions", () => {
  it("selects a merge method, confirms it, and publishes the fresh state", async () => {
    const item = pr();
    const merged: GithubWorkItem = {
      kind: "pr",
      title: item.title,
      url: item.url,
      state: "merged",
      updatedAt: "2026-09-16T08:05:00Z",
      labels: [],
      assignees: [],
      draft: false,
      repo: item.repo,
      number: item.number,
    };
    vi.mocked(githubPrAction).mockResolvedValue({
      acknowledged: true,
      outcome: "merged",
      item: merged,
      warning: null,
    });
    const onChange = vi.fn();
    act(() =>
      root.render(
        createElement(GithubPrActions, {
          item,
          baseRef: "main",
          headRef: "feature/inbox",
          onChange,
        }),
      ),
    );

    act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Merge options"]')!
        .click(),
    );
    const squash = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    ].find((button) => button.textContent?.includes("Squash and merge"))!;
    act(() => squash.click());

    const primary = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Squash and merge",
    )!;
    act(() => primary.click());
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Squash and merge?"]',
    )!;
    expect(dialog.textContent).toContain(
      "from “feature/inbox” will be combined into one commit on “main”",
    );

    await act(async () => {
      [...dialog.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "Squash and merge")!
        .click();
      await Promise.resolve();
    });

    expect(githubPrAction).toHaveBeenCalledWith(
      "/tmp/web",
      "acme/web",
      42,
      "squash",
    );
    expect(onChange).toHaveBeenCalledWith({
      ...item,
      ...merged,
      projectPath: "/tmp/web",
      provider: "github",
    });
  });

  it("treats a merge whose follow-up read failed as done, not as an error", async () => {
    // The mutation reached GitHub; only the read afterwards was refused. The
    // dialog must not stay open, or the person merges the pull request twice.
    vi.mocked(githubPrAction).mockResolvedValue({
      acknowledged: true,
      outcome: "merged",
      item: null,
      warning: "GitHub is rate limiting this account. Try again in 2 minutes.",
    });
    act(() =>
      root.render(
        createElement(GithubPrActions, {
          item: pr(),
          baseRef: "main",
          headRef: "feature/inbox",
        }),
      ),
    );
    act(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.getAttribute("aria-label") === "Merge options")!
        .click(),
    );
    act(() =>
      [
        ...document.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]"),
      ]
        .find((button) => button.textContent?.includes("Squash and merge"))!
        .click(),
    );
    act(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "Squash and merge")!
        .click(),
    );
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Squash and merge?"]',
    )!;
    await act(async () => {
      [...dialog.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "Squash and merge")!
        .click();
      await Promise.resolve();
    });

    expect(dialog.isConnected).toBe(false);
    expect(document.body.textContent).toContain("Merged.");
    expect(document.body.textContent).toContain(
      "GitHub is rate limiting this account.",
    );
    expect(document.body.textContent).toContain("Refresh to see its new state.");
  });

  it("keeps a failed close action open with GitHub's error", async () => {
    vi.mocked(githubPrAction).mockRejectedValue(
      new Error("You do not have permission to close this pull request"),
    );
    act(() =>
      root.render(
        createElement(GithubPrActions, {
          item: pr(),
          baseRef: "main",
          headRef: "feature/inbox",
        }),
      ),
    );

    const close = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Close pull request",
    )!;
    act(() => close.click());
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Close this pull request?"]',
    )!;
    await act(async () => {
      [...dialog.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "Close pull request")!
        .click();
      await Promise.resolve();
    });

    expect(dialog.textContent).toContain(
      "You do not have permission to close this pull request",
    );
    expect(dialog.querySelector('[role="alert"]')).toBeTruthy();
  });
});
