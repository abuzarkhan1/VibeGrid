// @vitest-environment happy-dom
import { act, createElement, Fragment, StrictMode, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InDialog, Popover } from "./Popover";
import { NativePopupHost } from "./NativePopupHost";
import { useDialogFocusScope } from "../hooks/useDialogFocusScope";

let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Popover focus", () => {
  it("waits until the placed surface is visible before focusing", async () => {
    const originalFocus = HTMLElement.prototype.focus;
    let hiddenFocusAttempts = 0;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if (this.textContent === "Menu action") {
        if (getComputedStyle(this).visibility === "hidden") {
          hiddenFocusAttempts += 1;
          return;
        }
      }
      originalFocus.call(this, options);
    });

    function Harness() {
      const [open, setOpen] = useState(false);
      return createElement(
        "div",
        null,
        createElement(
          "button",
          { type: "button", onClick: () => setOpen(true) },
          "Open menu",
        ),
        open
          ? createElement(
              Popover,
              {
                anchor: { x: 20, y: 20 },
                autoFocus: true,
                role: "menu",
              },
              createElement("button", { type: "button" }, "Menu action"),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    const trigger = document.querySelector<HTMLButtonElement>("button")!;
    await act(async () => trigger.click());
    const action = document.querySelector<HTMLButtonElement>(
      '[role="menu"] button',
    )!;

    expect(hiddenFocusAttempts).toBe(0);
    expect(document.activeElement).toBe(action);
  });

  it("keeps focus on an activedescendant menu surface", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return createElement(
        "div",
        null,
        createElement(
          "button",
          { type: "button", onClick: () => setOpen(true) },
          "Open menu",
        ),
        open
          ? createElement(
              Popover,
              {
                anchor: { x: 20, y: 20 },
                autoFocus: true,
                role: "menu",
                tabIndex: -1,
                "aria-activedescendant": "menu-item",
              },
              createElement(
                "button",
                {
                  id: "menu-item",
                  type: "button",
                  role: "menuitem",
                },
                "Menu item",
              ),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    await act(async () =>
      document.querySelector<HTMLButtonElement>("button")!.click(),
    );
    expect(document.activeElement).toBe(
      document.querySelector('[role="menu"]'),
    );
    expect(
      document.querySelector<HTMLButtonElement>("#menu-item")?.tabIndex,
    ).toBe(-1);
  });

  it.each(["web", "native"] as const)(
    "preserves focus placed by an autofocused child through the %s host",
    async (hostKind) => {
      const host = hostKind === "native" ? document.createElement("div") : null;
      if (host) document.body.append(host);

      function Harness() {
        const anchor = useRef<HTMLButtonElement>(null);
        return createElement(
          "div",
          null,
          createElement("button", { ref: anchor, type: "button" }, "Trigger"),
          createElement(
            Popover,
            { anchor, autoFocus: true, role: "dialog" },
            createElement("button", { type: "button" }, "First action"),
            createElement(
              "button",
              { type: "button", autoFocus: true },
              "Autofocused action",
            ),
          ),
        );
      }

      const harness = createElement(StrictMode, null, createElement(Harness));
      await act(async () =>
        root.render(
          host
            ? createElement(NativePopupHost.Provider, { value: host }, harness)
            : harness,
        ),
      );

      expect(document.activeElement).toBe(
        Array.from(document.querySelectorAll("button")).find(
          (button) => button.textContent === "Autofocused action",
        ),
      );
    },
  );

  it("registers menu items even when autofocus is disabled", async () => {
    await act(async () =>
      root.render(
        createElement(
          Popover,
          { anchor: { x: 20, y: 20 }, role: "menu" },
          createElement(
            "button",
            { type: "button", role: "menuitem" },
            "Menu item",
          ),
        ),
      ),
    );
    expect(
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')?.tabIndex,
    ).toBe(-1);
  });

  it("removes dynamically added menu items from the Tab order", async () => {
    function Harness() {
      const [count, setCount] = useState(1);
      return createElement(
        "div",
        null,
        createElement(
          "button",
          { type: "button", onClick: () => setCount((value) => value + 1) },
          "Add item",
        ),
        createElement(
          Popover,
          { anchor: { x: 20, y: 20 }, autoFocus: true, role: "menu" },
          Array.from({ length: count }, (_, index) =>
            createElement(
              "button",
              { key: index, type: "button", role: "menuitem" },
              `Menu item ${index + 1}`,
            ),
          ),
        ),
      );
    }

    await act(async () => root.render(createElement(Harness)));
    const add = document.querySelector<HTMLButtonElement>("button")!;
    const first =
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(first.tabIndex).toBe(-1);
    await act(async () => add.click());
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.tabIndex)).toEqual([-1, -1]);
  });

  it("removes menu items added by child-owned state from the Tab order", async () => {
    function DynamicMenuItems() {
      const [count, setCount] = useState(1);
      return Array.from({ length: count }, (_, index) =>
        createElement(
          "button",
          {
            key: index,
            type: "button",
            role: "menuitem",
            onClick: () => setCount((value) => value + 1),
          },
          `Child item ${index + 1}`,
        ),
      );
    }

    await act(async () =>
      root.render(
        createElement(
          Popover,
          { anchor: { x: 20, y: 20 }, autoFocus: true, role: "menu" },
          createElement(DynamicMenuItems),
        ),
      ),
    );
    const first =
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    await act(async () => {
      first.click();
      await Promise.resolve();
    });
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.tabIndex)).toEqual([-1, -1]);
  });

  it("removes ordinary menu items from the Tab order", async () => {
    await act(async () =>
      root.render(
        createElement(
          Popover,
          { anchor: { x: 20, y: 20 }, autoFocus: true, role: "menu" },
          createElement(
            "button",
            { type: "button", role: "menuitem" },
            "First item",
          ),
          createElement(
            "button",
            { type: "button", role: "menuitem" },
            "Second item",
          ),
        ),
      ),
    );
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    expect(document.activeElement).toBe(items[0]);
    expect(items.map((item) => item.tabIndex)).toEqual([-1, -1]);
  });

  it("closes an ordinary menu and moves Tab focus beside its trigger", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement>(null);
      return createElement(
        "div",
        null,
        createElement("button", { type: "button" }, "Before menu"),
        createElement(
          "button",
          { ref: trigger, type: "button", onClick: () => setOpen(true) },
          "Open menu",
        ),
        createElement("button", { type: "button" }, "After menu"),
        open
          ? createElement(
              Popover,
              {
                anchor: trigger,
                autoFocus: true,
                role: "menu",
                onDismiss: () => setOpen(false),
              },
              createElement(
                "button",
                { type: "button", role: "menuitem" },
                "Menu item",
              ),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    const [before, trigger, after] = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button"),
    );
    await act(async () => trigger.click());
    const item =
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    const tab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => item.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(after);

    await act(async () => trigger.click());
    const reopenedItem =
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    const reverseTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => reopenedItem.dispatchEvent(reverseTab));
    expect(reverseTab.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("moves Tab from a point menu relative to the previous focus", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return createElement(
        "div",
        null,
        createElement("button", { type: "button" }, "Before menu"),
        createElement(
          "button",
          { type: "button", onClick: () => setOpen(true) },
          "Open menu",
        ),
        createElement("button", { type: "button" }, "After menu"),
        open
          ? createElement(
              Popover,
              {
                anchor: { x: 20, y: 20 },
                autoFocus: true,
                onDismiss: () => setOpen(false),
                role: "menu",
              },
              createElement(
                "button",
                { type: "button", role: "menuitem" },
                "Menu item",
              ),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    const [before, opener] = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button"),
    );
    before.focus();
    await act(async () => opener.click());
    const item =
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    const tab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => item.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("removes checkbox and radio menu items from the Tab order", async () => {
    await act(async () =>
      root.render(
        createElement(
          Popover,
          { anchor: { x: 20, y: 20 }, autoFocus: true, role: "menu" },
          createElement(
            "button",
            { type: "button", role: "menuitemcheckbox" },
            "Toggle item",
          ),
          createElement(
            "button",
            { type: "button", role: "menuitemradio" },
            "Radio item",
          ),
        ),
      ),
    );
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemcheckbox"],[role="menuitemradio"]',
      ),
    );
    expect(document.activeElement).toBe(items[0]);
    expect(items.map((item) => item.tabIndex)).toEqual([-1, -1]);
  });

  it("skips hidden controls when choosing initial focus", async () => {
    const originalFocus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if (this.closest("[hidden]")) return;
      originalFocus.call(this, options);
    });

    function Harness() {
      const [open, setOpen] = useState(false);
      return createElement(
        "div",
        null,
        createElement(
          "button",
          { type: "button", onClick: () => setOpen(true) },
          "Open menu",
        ),
        open
          ? createElement(
              Popover,
              {
                anchor: { x: 20, y: 20 },
                autoFocus: true,
                role: "dialog",
              },
              createElement(
                "button",
                { type: "button", hidden: true },
                "Hidden",
              ),
              createElement("button", { type: "button" }, "Visible"),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    await act(async () =>
      document.querySelector<HTMLButtonElement>("button")!.click(),
    );
    expect(document.activeElement).toBe(
      Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent === "Visible",
      ),
    );
  });

  it("focuses its first control and restores the trigger when dismissed", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return createElement(
        "div",
        null,
        createElement("button", { type: "button" }, "Other control"),
        createElement(
          "button",
          { type: "button", onClick: () => setOpen(true) },
          "Workspace",
        ),
        open
          ? createElement(
              Popover,
              {
                anchor:
                  document.querySelectorAll<HTMLButtonElement>("button")[1],
                autoFocus: true,
                onDismiss: () => setOpen(false),
                role: "dialog",
              },
              createElement("button", { type: "button" }, "Current checkout"),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    const [other, trigger] = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button"),
    );
    other.focus();
    await act(async () => trigger.click());
    expect(document.activeElement).toBe(
      document.querySelector<HTMLButtonElement>('[role="dialog"] button'),
    );

    await act(async () =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    );
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.render(null));
  });

  it("coordinates nested dialog focus without either scope stealing Tab", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const panel = useDialogFocusScope<HTMLDivElement>({
        trap: true,
        inert: true,
      });
      return createElement(
        "div",
        { ref: panel, role: "dialog" },
        createElement("button", { type: "button" }, "Parent control"),
        createElement(
          "button",
          { type: "button", onClick: () => setOpen(true) },
          "Open menu",
        ),
        createElement(
          InDialog.Provider,
          { value: true },
          open
            ? createElement(
                Popover,
                {
                  anchor: { x: 20, y: 20 },
                  autoFocus: true,
                  onDismiss: () => setOpen(false),
                  role: "dialog",
                  "aria-label": "Nested dialog",
                },
                createElement("button", { type: "button" }, "Child first"),
                createElement("button", { type: "button" }, "Child second"),
              )
            : null,
        ),
      );
    }

    await act(async () => root.render(createElement(Harness)));
    const opener = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Open menu",
    )!;
    await act(async () => opener.click());
    const [first, second] = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[role="dialog"][aria-label="Nested dialog"] button',
      ),
    );
    expect(document.activeElement).toBe(first);

    await act(async () =>
      first.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.activeElement).toBe(second);

    await act(async () =>
      second.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.activeElement).toBe(first);

    opener.focus();
    const parentControl = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Parent control",
    )!;
    await act(async () =>
      opener.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.activeElement).toBe(parentControl);
  });

  it.each(["web", "native"] as const)(
    "keeps a co-mounted portalled child outside its modal's inert lock through the %s host",
    async (hostKind) => {
      const host = hostKind === "native" ? document.createElement("div") : null;
      if (host) document.body.append(host);
      const background = document.createElement("button");
      background.textContent = "Background";
      document.body.append(background);

      function Harness() {
        const panel = useDialogFocusScope<HTMLDivElement>({
          trap: true,
          inert: true,
        });
        return createElement(
          "div",
          { ref: panel, role: "dialog", "aria-label": "Parent dialog" },
          createElement("button", { type: "button" }, "Parent control"),
          createElement(
            InDialog.Provider,
            { value: true },
            createElement(
              Popover,
              {
                anchor: { x: 40, y: 40 },
                autoFocus: true,
                role: "dialog",
                "aria-label": "Child dialog",
              },
              createElement("button", { type: "button" }, "Child control"),
            ),
          ),
        );
      }

      const harness = createElement(Harness);
      await act(async () =>
        root.render(
          host
            ? createElement(NativePopupHost.Provider, { value: host }, harness)
            : createElement(InDialog.Provider, { value: true }, harness),
        ),
      );

      const child = Array.from(document.querySelectorAll("button")).find(
        (button) => button.textContent === "Child control",
      )!;
      expect(child.closest("[inert]")).toBeNull();
      expect(document.activeElement).toBe(child);
      expect(background.inert).toBe(true);
    },
  );

  it("does not let a parent menu steal Tab from a portalled child", async () => {
    const dismissParent = vi.fn();
    function Harness() {
      const [parentOpen, setParentOpen] = useState(false);
      const [childOpen, setChildOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement>(null);
      return createElement(
        "div",
        null,
        createElement(
          "button",
          { ref: trigger, type: "button", onClick: () => setParentOpen(true) },
          "Open parent",
        ),
        createElement("button", { type: "button" }, "After parent"),
        parentOpen
          ? createElement(
              Popover,
              {
                anchor: trigger,
                autoFocus: true,
                onDismiss: (reason) => {
                  dismissParent(reason);
                  setParentOpen(false);
                },
                role: "menu",
                "aria-label": "Parent menu",
              },
              createElement(
                "button",
                { type: "button", role: "menuitem" },
                "Parent item",
              ),
              createElement(
                "button",
                {
                  type: "button",
                  role: "menuitem",
                  onClick: () => setChildOpen(true),
                },
                "Open child",
              ),
            )
          : null,
        childOpen
          ? createElement(
              Popover,
              {
                anchor: { x: 40, y: 40 },
                autoFocus: true,
                role: "dialog",
                "aria-label": "Child dialog",
              },
              createElement("button", { type: "button" }, "Child control"),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    await act(async () =>
      document.querySelector<HTMLButtonElement>("button")!.click(),
    );
    const childOpener = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "Open child")!;
    await act(async () => childOpener.click());
    const child = document.querySelector<HTMLButtonElement>(
      '[role="dialog"] button',
    )!;
    expect(document.activeElement).toBe(child);

    await act(async () =>
      child.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(dismissParent).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(document.activeElement).toBe(child);
  });

  it.each(["web", "native"] as const)(
    "dismisses only the topmost popover on Escape through the %s host",
    async (hostKind) => {
      const dismissParent = vi.fn();
      const dismissChild = vi.fn();
      const host = hostKind === "native" ? document.createElement("div") : null;
      host?.classList.add("native-popup-host");
      if (host) document.body.append(host);

      function Harness() {
        const [parentOpen, setParentOpen] = useState(false);
        const [childOpen, setChildOpen] = useState(false);
        const trigger = useRef<HTMLButtonElement>(null);
        return createElement(
          Fragment,
          null,
          createElement(
            "button",
            { ref: trigger, type: "button", onClick: () => setParentOpen(true) },
            "Open parent",
          ),
          parentOpen
            ? createElement(
                Popover,
                {
                  anchor: trigger,
                  autoFocus: true,
                  onDismiss: (reason) => {
                    dismissParent(reason);
                    setParentOpen(false);
                  },
                  role: "dialog",
                  "aria-label": "Parent",
                },
                createElement(
                  "button",
                  { type: "button", onClick: () => setChildOpen(true) },
                  "Open child",
                ),
              )
            : null,
          childOpen
            ? createElement(
                Popover,
                {
                  anchor: { x: 40, y: 40 },
                  autoFocus: true,
                  onDismiss: (reason) => {
                    dismissChild(reason);
                    setChildOpen(false);
                  },
                  role: "dialog",
                  "aria-label": "Child",
                },
                createElement("button", { type: "button" }, "Child action"),
              )
            : null,
        );
      }

      const harness = createElement(Harness);
      await act(async () =>
        root.render(
          host
            ? createElement(NativePopupHost.Provider, { value: host }, harness)
            : harness,
        ),
      );
      await act(async () =>
        document.querySelector<HTMLButtonElement>("button")!.click(),
      );
      const childOpener = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
      ).find((button) => button.textContent === "Open child")!;
      await act(async () => childOpener.click());
      const child = document.querySelector<HTMLButtonElement>(
        '[aria-label="Child"] button',
      )!;
      expect(document.activeElement).toBe(child);

      await act(async () =>
        child.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      expect(dismissChild).toHaveBeenCalledWith("escape");
      expect(dismissParent).not.toHaveBeenCalled();
      expect(document.querySelector('[aria-label="Child"]')).toBeNull();
      expect(document.querySelector('[aria-label="Parent"]')).not.toBeNull();
    },
  );

  it.each(["web", "native"] as const)(
    "preserves child autofocus when nested surfaces mount together through the %s host",
    async (hostKind) => {
      const host = hostKind === "native" ? document.createElement("div") : null;
      if (host) document.body.append(host);
      const surfaces = createElement(
        Popover,
        { anchor: { x: 20, y: 20 }, autoFocus: true, role: "dialog" },
        createElement("button", { type: "button" }, "Parent action"),
        createElement(
          Popover,
          { anchor: { x: 40, y: 40 }, autoFocus: true, role: "dialog" },
          createElement("button", { type: "button" }, "Child action"),
        ),
      );
      await act(async () =>
        root.render(
          host
            ? createElement(NativePopupHost.Provider, { value: host }, surfaces)
            : surfaces,
        ),
      );

      expect(document.activeElement).toBe(
        Array.from(document.querySelectorAll("button")).find(
          (button) => button.textContent === "Child action",
        ),
      );
    },
  );

  it.each(["web", "native"] as const)(
    "gives Escape to the focused equal-layer child through the %s host",
    async (hostKind) => {
      const dismissParent = vi.fn();
      const dismissChild = vi.fn();
      const host = hostKind === "native" ? document.createElement("div") : null;
      if (host) document.body.append(host);
      const surfaces = createElement(
        Popover,
        {
          anchor: { x: 20, y: 20 },
          autoFocus: true,
          onDismiss: dismissParent,
          role: "dialog",
        },
        createElement("button", { type: "button" }, "Parent action"),
        createElement(
          Popover,
          {
            anchor: { x: 40, y: 40 },
            autoFocus: true,
            onDismiss: dismissChild,
            role: "dialog",
          },
          createElement("button", { type: "button" }, "Child action"),
        ),
      );
      await act(async () =>
        root.render(
          host
            ? createElement(NativePopupHost.Provider, { value: host }, surfaces)
            : surfaces,
        ),
      );
      const child = Array.from(document.querySelectorAll("button")).find(
        (button) => button.textContent === "Child action",
      )!;
      child.focus();

      await act(async () =>
        child.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      expect(dismissChild).toHaveBeenCalledWith("escape");
      expect(dismissParent).not.toHaveBeenCalled();
    },
  );

  it.each(["web", "native"] as const)(
    "treats an anchor click as a toggle through the %s host",
    async (hostKind) => {
      const host = hostKind === "native" ? document.createElement("div") : null;
      if (host) document.body.append(host);

      function Harness() {
        const [open, setOpen] = useState(false);
        const anchor = useRef<HTMLButtonElement>(null);
        return createElement(
          "div",
          null,
          createElement(
            "button",
            { ref: anchor, type: "button", onClick: () => setOpen((value) => !value) },
            "Toggle popover",
          ),
          open
            ? createElement(
                Popover,
                {
                  anchor,
                  autoFocus: true,
                  onDismiss: () => setOpen(false),
                  role: "dialog",
                },
                createElement("button", { type: "button" }, "Popover action"),
              )
            : null,
        );
      }

      const harness = createElement(Harness);
      await act(async () =>
        root.render(
          host
            ? createElement(NativePopupHost.Provider, { value: host }, harness)
            : harness,
        ),
      );
      const trigger = document.querySelector<HTMLButtonElement>("button")!;
      await act(async () => trigger.click());
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      await act(async () =>
        trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })),
      );
      await act(async () => trigger.click());
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    },
  );

  it("does not override focus explicitly restored by its owner", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const returnTarget = useRef<HTMLButtonElement>(null);
      return createElement(
        "div",
        null,
        createElement(
          "button",
          { ref: returnTarget, type: "button" },
          "Return target",
        ),
        createElement(
          "button",
          { type: "button", onClick: () => setOpen(true) },
          "Open menu",
        ),
        open
          ? createElement(
              Popover,
              {
                anchor: { x: 20, y: 20 },
                autoFocus: true,
                onDismiss: () => {
                  setOpen(false);
                  returnTarget.current?.focus();
                },
                role: "menu",
              },
              createElement("button", { type: "button" }, "Action"),
            )
          : null,
      );
    }

    await act(async () => root.render(createElement(Harness)));
    const [returnTarget, trigger] = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button"),
    );
    await act(async () => trigger.click());
    expect(document.activeElement).toBe(
      document.querySelector<HTMLButtonElement>('[role="menu"] button'),
    );
    await act(async () =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    );
    expect(document.activeElement).toBe(returnTarget);
  });
});
