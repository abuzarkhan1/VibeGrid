// @vitest-environment happy-dom
import {
  act,
  createElement,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const availability = vi.hoisted(() => ({
  probed: false,
  unavailable: new Set<string>(),
}));

vi.mock("../../../integrations/harness/core/availability", () => ({
  getHarnessAvailabilitySnapshot: () => 0,
  hasProbedHarnessAvailability: () => availability.probed,
  isHarnessAvailable: (id: string) => !availability.unavailable.has(id),
  probeHarnessAvailability: () => Promise.resolve(),
  subscribeHarnessAvailability: () => () => undefined,
  harnessUnavailableHint: (id: string) =>
    `${id} CLI not found. Install it, or restart VibeGrid if it is already installed.`,
}));

const refreshCalls = vi.hoisted(
  () => [] as Array<{ ids: string[]; options?: { force?: boolean } }>,
);

vi.mock("../../../integrations/harness/core/registry", () => ({
  refreshHarnessCatalogs: (
    ids: Iterable<string>,
    options?: { force?: boolean },
  ) => {
    refreshCalls.push({ ids: [...ids], options });
    return Promise.resolve();
  },
}));

vi.mock("../../../shared/ui/Popover", () => ({
  Popover: ({
    children,
    role,
    className,
    tabIndex,
    onKeyDown,
    ...props
  }: {
    children: ReactNode;
    role?: string;
    className?: string;
    tabIndex?: number;
    onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
    autoFocus?: boolean;
    id?: string;
    "aria-activedescendant"?: string;
    minHeight?: number;
    maxHeight?: number;
    style?: CSSProperties;
    anchor?: unknown;
    side?: string;
    "aria-label"?: string;
    "data-model-picker"?: boolean;
  }) =>
    createElement(
      "div",
      {
        role,
        className,
        tabIndex,
        onKeyDown,
        id: props.id,
        "data-auto-focus": props.autoFocus ? "true" : undefined,
        "aria-activedescendant": props["aria-activedescendant"],
        style: props.style,
        "data-min-height": props.minHeight,
        "data-max-height": props.maxHeight,
        "data-anchor-element":
          props.anchor instanceof HTMLElement ||
          (typeof props.anchor === "object" &&
            props.anchor != null &&
            "current" in props.anchor &&
            props.anchor.current instanceof HTMLElement)
            ? "true"
            : "false",
        "data-side": props.side,
        "aria-label": props["aria-label"],
        "data-model-picker": props["data-model-picker"] ? "" : undefined,
      },
      children,
    ),
}));

import { ModelControlPills, ModelPicker } from "./ModelPicker";
import {
  resetHarnessModelOverlays,
  saveRecentModelChoice,
  setHarnessModels,
  setHarnessModelsForAccount,
} from "../model/models";
import {
  beginHarnessCatalogRefresh,
  resetHarnessCatalogRefreshState,
} from "../../../integrations/harness/core/catalogRefreshState";
import {
  saveProviderAccount,
  selectProviderAccount,
} from "../../providers/model/providerAccounts";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  resetHarnessModelOverlays();
  resetHarnessCatalogRefreshState();
  refreshCalls.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  resetHarnessModelOverlays();
  resetHarnessCatalogRefreshState();
  availability.probed = false;
  availability.unavailable.clear();
  container.remove();
  vi.unstubAllGlobals();
});

function hover(element: Element) {
  act(() => {
    element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  });
}

function contextMenu(element: Element) {
  act(() => {
    element.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 80,
      }),
    );
  });
}

function keyDown(target: EventTarget, key: string) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

function inputText(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("model picker", () => {
  it("shows the model name and effort in the combined picker", () => {
    const onChange = vi.fn();
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "grok",
          model: "grok:grok-4.6",
          values: { effort: "high" },
          onChange,
          onSettingsChange,
        }),
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.textContent).toBe("Grok 4.6High");
    expect(trigger.getAttribute("aria-label")).toBe(
      "Grok Build Grok 4.6, effort High",
    );
    expect(
      [...trigger.querySelectorAll("span")].map((span) => span.textContent),
    ).toContain("High");
    expect(trigger.querySelector("svg")).not.toBeNull();

    act(() => trigger.click());
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    expect(modelRow.textContent).toContain("Grok 4.6");
    expect(modelRow.querySelectorAll("svg")).toHaveLength(2);

    hover(modelRow);
    const modelFlyout = container.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Models"]',
    )!;
    expect(modelFlyout.style.height).toBe("360px");
    expect(modelFlyout.dataset.minHeight).toBe("362");
    expect(modelFlyout.dataset.maxHeight).toBe("362");
    expect(
      container.querySelector('[role="tablist"][aria-orientation="vertical"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[role="tab"][aria-label="Favorites"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[role="tab"][aria-label="Antigravity"]'),
    ).not.toBeNull();
    const grokTab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="Grok Build"]',
    )!;
    expect(grokTab.className).toContain("rounded-md");
    expect(grokTab.className).not.toContain("transition");
    hover(grokTab);
    expect(grokTab.getAttribute("aria-selected")).toBe("true");
    expect(
      [...container.querySelectorAll('[role="option"]')].some(
        (option) => option.textContent === "Grok 4.6",
      ),
    ).toBe(true);
    const selectedOption = container.querySelector<HTMLButtonElement>(
      '[role="option"][aria-selected="true"]',
    )!;
    const selectedRow = selectedOption.parentElement!;
    const favoriteButton = selectedRow.querySelector<HTMLButtonElement>(
      'button[aria-label="Add to favorites"]',
    )!;
    expect(favoriteButton.className).toContain("opacity-0");
    expect(favoriteButton.className).toContain("group-hover:opacity-100");
    expect(selectedRow.lastElementChild?.querySelector("svg")).not.toBeNull();
    const unselectedOption = container.querySelector<HTMLButtonElement>(
      '[role="option"][aria-selected="false"]',
    )!;
    const unselectedRow = unselectedOption.parentElement!;
    expect(unselectedRow.lastElementChild?.getAttribute("aria-label")).toBe(
      "Add to favorites",
    );
    expect(
      container.querySelector('input[aria-label="Search models"]'),
    ).not.toBeNull();

    const slider = container.querySelector<HTMLInputElement>(
      '[data-slot="effort-slider-card"] input[type="range"]',
    )!;
    expect(slider.getAttribute("aria-label")).toBe("Effort");
    expect(slider.getAttribute("aria-valuetext")).toBe("High");
    expect([slider.min, slider.max, slider.value]).toEqual(["0", "3", "2"]);
    expect(
      container.querySelector('[data-slot="effort-slider-label"]')?.textContent,
    ).toBe("High");
    inputText(slider, "3");

    expect(onSettingsChange).toHaveBeenCalledWith({ effort: "xhigh" });
    expect(onChange).not.toHaveBeenCalled();
    expect(
      container.querySelector('[role="menu"][aria-label="Model and settings"]'),
    ).not.toBeNull();
  });

  it("mounts every picker menu inside a compact popover card", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "ultrafast" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );

    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Model and settings"]',
    )!;
    expect(menu.classList.contains("compact-popover")).toBe(true);
    const content = menu.querySelector<HTMLElement>(
      ".compact-popover__content",
    );
    expect(content).not.toBeNull();
    expect(
      content!.querySelectorAll('[role^="menuitem"]').length,
    ).toBeGreaterThan(0);

    const speedRow = [
      ...menu.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Speed"))!;
    expect(speedRow).toBeTruthy();
    hover(speedRow);
    const submenu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Speed"]',
    )!;
    expect(submenu.classList.contains("compact-popover")).toBe(true);
    expect(submenu.querySelector(".compact-popover__content")).not.toBeNull();
  });

  it("resets the effort slider to the model default", () => {
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "antigravity",
          model: "antigravity:gemini-3.8-flash",
          values: { effort: "low" },
          onChange: vi.fn(),
          onSettingsChange,
        }),
      ),
    );

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );

    const slider = container.querySelector<HTMLInputElement>(
      '[data-slot="effort-slider-card"] input[type="range"]',
    )!;
    expect([slider.min, slider.max, slider.value]).toEqual(["0", "2", "0"]);

    const reset = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Reset effort to default"]',
    )!;
    expect(reset.disabled).toBe(false);
    act(() => reset.click());
    expect(onSettingsChange).toHaveBeenCalledWith({ effort: "high" });

    act(() =>
      root.render(
        createElement(ModelPicker, {
          key: "at-default",
          harness: "antigravity",
          model: "antigravity:gemini-3.8-flash",
          values: { effort: "high" },
          onChange: vi.fn(),
          onSettingsChange,
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );
    expect(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Reset effort to default"]',
      )!.disabled,
    ).toBe(true);
  });

  function ladderModel(id: string, name: string) {
    return {
      id,
      harness: "claude" as const,
      name,
      settings: [
        {
          id: "effort",
          label: "Effort",
          kind: "select" as const,
          value: "medium",
          options: [
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ],
        },
      ],
    };
  }

  function openFlyout(model: string, onChange = vi.fn()) {
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model,
          values: {},
          onChange,
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );
    openModelList();
    return onChange;
  }

  function openModelList() {
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);
  }

  function pickOption(name: string) {
    const option = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ].find((button) => button.textContent === name)!;
    act(() => option.click());
  }

  function menuOpen() {
    return (
      container.querySelector(
        '[role="menu"][aria-label="Model and settings"]',
      ) != null
    );
  }

  it("keeps DOM focus on the highlighted main-menu entry", () => {
    const model = ladderModel("claude:alpha", "Alpha");
    setHarnessModels("claude", [
      {
        ...model,
        settings: [
          ...model.settings,
          {
            id: "fast",
            label: "Fast",
            kind: "toggle" as const,
            value: "false",
            options: [
              { value: "false", label: "Off" },
              { value: "true", label: "On" },
            ],
          },
        ],
      },
    ]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model: "claude:alpha",
          values: {},
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );
    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Model and settings"]',
    )!;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'),
    );
    expect(items.length).toBeGreaterThan(1);

    items[0].focus();
    keyDown(items[0], "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    keyDown(items[1], "ArrowUp");
    expect(document.activeElement).toBe(items[0]);
    keyDown(items[0], "End");
    expect(document.activeElement).toBe(items[items.length - 1]);
    keyDown(items[items.length - 1], "Home");
    expect(document.activeElement).toBe(items[0]);
  });

  it("activates the focused toggle with Space", () => {
    const model = ladderModel("claude:alpha", "Alpha");
    setHarnessModels("claude", [
      {
        ...model,
        settings: [
          ...model.settings,
          {
            id: "fast",
            label: "Fast",
            kind: "toggle" as const,
            value: "false",
            options: [
              { value: "false", label: "Off" },
              { value: "true", label: "On" },
            ],
          },
        ],
      },
    ]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model: "claude:alpha",
          values: {},
          onChange: vi.fn(),
          onSettingsChange,
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );
    const toggle = container.querySelector<HTMLButtonElement>(
      '[role="menuitemcheckbox"]',
    )!;
    toggle.focus();
    keyDown(toggle, " ");
    expect(onSettingsChange).toHaveBeenCalledWith({ fast: "true" });
  });

  it("keeps the picker open after picking another model with an effort ladder", () => {
    setHarnessModels("claude", [
      ladderModel("claude:alpha", "Alpha"),
      ladderModel("claude:beta", "Beta"),
    ]);
    const onChange = openFlyout("claude:alpha");

    pickOption("Beta");

    expect(onChange).toHaveBeenCalledWith("claude", "claude:beta");
    expect(menuOpen()).toBe(true);
    expect(
      container.querySelector('[data-slot="effort-slider-card"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[role="dialog"][aria-label="Models"]'),
    ).not.toBeNull();
  });

  it("keeps the picker open when selecting a starred model", () => {
    setHarnessModels("claude", [
      ladderModel("claude:alpha", "Alpha"),
      ladderModel("claude:beta", "Beta"),
    ]);
    localStorage.setItem(
      "vibegrid.favoriteModels",
      JSON.stringify(["claude:beta"]),
    );
    const onChange = openFlyout("claude:alpha");
    const favoritesTab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="Favorites"]',
    )!;
    act(() => favoritesTab.click());

    pickOption("Beta");

    expect(onChange).toHaveBeenCalledWith("claude", "claude:beta");
    expect(menuOpen()).toBe(true);
    expect(
      container.querySelector('[data-slot="effort-slider-card"]'),
    ).not.toBeNull();
  });

  it("closes after re-picking the current model or picking one without a ladder", () => {
    setHarnessModels("claude", [
      ladderModel("claude:alpha", "Alpha"),
      { id: "claude:plain", harness: "claude" as const, name: "Plain" },
    ]);
    const onChange = openFlyout("claude:alpha");

    pickOption("Alpha");
    expect(onChange).toHaveBeenCalledWith("claude", "claude:alpha");
    expect(menuOpen()).toBe(false);

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );
    openModelList();
    pickOption("Plain");
    expect(onChange).toHaveBeenCalledWith("claude", "claude:plain");
    expect(menuOpen()).toBe(false);
  });

  it("closes in menu mode even when the picked model has a ladder", () => {
    setHarnessModels("claude", [
      ladderModel("claude:alpha", "Alpha"),
      { id: "claude:plain", harness: "claude" as const, name: "Plain" },
    ]);
    const onChange = openFlyout("claude:plain");

    pickOption("Alpha");

    expect(onChange).toHaveBeenCalledWith("claude", "claude:alpha");
    expect(menuOpen()).toBe(false);
  });

  it("keeps the picker open after picking a starred model without a ladder", () => {
    localStorage.setItem(
      "vibegrid.favoriteModels",
      JSON.stringify(["claude:starred"]),
    );
    setHarnessModels("claude", [
      ladderModel("claude:alpha", "Alpha"),
      { id: "claude:starred", harness: "claude" as const, name: "Starred" },
    ]);
    const onChange = openFlyout("claude:alpha");

    const option = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ].find((button) => button.textContent?.includes("Starred"))!;
    act(() => option.click());

    expect(onChange).toHaveBeenCalledWith("claude", "claude:starred");
    expect(menuOpen()).toBe(true);
  });

  it("glows on High when it is the highest advertised effort", () => {
    setHarnessModels("claude", [
      {
        id: "claude:high-limit",
        harness: "claude",
        name: "High limit",
        settings: [
          {
            id: "effort",
            label: "Effort",
            kind: "select",
            value: "high",
            options: [
              { value: "high", label: "High" },
              { value: "medium", label: "Medium" },
              { value: "low", label: "Low" },
            ],
          },
        ],
      },
    ]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model: "claude:high-limit",
          values: { effort: "high" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );
    expect(
      container
        .querySelector(".picker-effort-slider")
        ?.classList.contains("is-max"),
    ).toBe(true);
  });

  it("lights only the highest available effort level", () => {
    setHarnessModels("claude", [
      {
        id: "claude:opus-max",
        harness: "claude",
        name: "Opus Max",
        nativeId: "opus-max",
        settings: [
          {
            id: "effort",
            label: "Effort",
            kind: "select",
            value: "high",
            options: [
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
              { value: "max", label: "Max" },
              { value: "ultrathink", label: "Ultrathink" },
            ],
          },
        ],
      },
    ]);

    function StatefulPicker() {
      const [values, setValues] = useState<Record<string, string>>({
        effort: "high",
      });
      return createElement(ModelPicker, {
        harness: "claude",
        model: "claude:opus-max",
        values,
        onChange: vi.fn(),
        onSettingsChange: setValues,
      });
    }

    act(() => root.render(createElement(StatefulPicker)));
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );

    const slider = () =>
      container.querySelector<HTMLElement>(".picker-effort-slider")!;
    expect(slider().classList.contains("is-max")).toBe(false);

    inputText(slider().querySelector("input")!, "3");
    expect(
      container.querySelector('[data-slot="effort-slider-label"]')?.textContent,
    ).toBe("Max");
    expect(slider().classList.contains("is-max")).toBe(false);

    inputText(slider().querySelector("input")!, "4");
    expect(slider().classList.contains("is-max")).toBe(true);
  });

  it.each([
    ["claude:opus-5", "Claude Opus 5 (1M context)", "Opus 5 (1M context)"],
    [
      "claude:opus-5-5",
      "Claude Opus 5.5 (1M context)",
      "Opus 5.5 (1M context)",
    ],
    ["claude:opus-5-5", "Opus 5.5 (1M context)", "Opus 5.5 (1M context)"],
  ])("keeps %s version and context qualifier visible", (id, name, visible) => {
    setHarnessModels("claude", [{ id, harness: "claude", name }]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model: id,
          values: {},
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.querySelector("span")?.textContent).toBe(visible);
    expect(trigger.getAttribute("aria-label")).toContain(name);
    expect(trigger.title).toContain(name);
  });

  it("lists Claude Opus 5.5 after Opus 5 in the built-in Claude catalog", () => {
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model: "claude:opus-5-5",
          values: {},
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.querySelector("span")?.textContent).toBe("Opus 5.5");
    expect(trigger.getAttribute("aria-label")).toContain("Claude Opus 5.5");
    expect(trigger.title).toContain("Claude Opus 5.5");

    act(() => trigger.click());
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"));
    if (modelRow) hover(modelRow);
    const options = [...container.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent,
    );
    expect(options).toContain("Claude Opus 5.5");
    expect(options.indexOf("Claude Opus 5.5")).toBe(
      options.indexOf("Claude Opus 5") + 1,
    );
  });

  it("shows a saved Claude version's settings when only its alias is live", () => {
    setHarnessModels("claude", [
      {
        id: "claude:opus",
        harness: "claude",
        name: "Opus 5.5",
        nativeId: "opus",
        aliasTarget: "claude-opus-5-5",
        settings: [
          {
            id: "effort",
            label: "Reasoning",
            kind: "select",
            value: "high",
            options: [{ value: "high", label: "High" }],
          },
          {
            id: "fast",
            label: "Fast",
            kind: "toggle",
            value: "false",
            options: [
              { value: "true", label: "On" },
              { value: "false", label: "Off" },
            ],
          },
        ],
      },
    ]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model: "claude:opus-5-5",
          values: {},
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
        .click(),
    );
    const rows = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].map((button) => button.textContent ?? "");
    expect(rows.some((row) => row.startsWith("Effort"))).toBe(true);
    expect(rows.some((row) => row.startsWith("Fast"))).toBe(true);
  });

  it("groups OpenCode models by provider and searches provider names", () => {
    setHarnessModels("opencode", [
      {
        id: "opencode:opencode-go/gpt-5.6-luna",
        harness: "opencode",
        name: "GPT-5.6 Luna",
        nativeId: "opencode-go/gpt-5.6-luna",
        provider: { id: "opencode-go", name: "OpenCode Go" },
      },
      {
        id: "opencode:openai/gpt-5.6-luna",
        harness: "opencode",
        name: "GPT-5.6 Luna",
        nativeId: "openai/gpt-5.6-luna",
        provider: { id: "openai", name: "OpenAI" },
      },
      {
        id: "opencode:openai/gpt-5.6-luna-fast",
        harness: "opencode",
        name: "GPT-5.6 Luna Fast",
        nativeId: "openai/gpt-5.6-luna-fast",
        provider: { id: "openai", name: "OpenAI" },
      },
    ]);

    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "opencode",
          model: "opencode:opencode-go/gpt-5.6-luna",
          values: {},
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.getAttribute("aria-label")).toBe(
      "OpenCode, OpenCode Go, GPT-5.6 Luna",
    );
    act(() => trigger.click());
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);

    expect(
      [...container.querySelectorAll('[role="group"]')].map((group) =>
        group.getAttribute("aria-label"),
      ),
    ).toEqual(["OpenCode Go", "OpenAI"]);
    expect(
      container.querySelector('[role="group"][aria-label="OpenCode Go"]')
        ?.textContent,
    ).toContain("GPT-5.6 Luna");
    expect(
      container.querySelector(
        '[role="option"][aria-label="GPT-5.6 Luna, OpenCode Go"]',
      ),
    ).not.toBeNull();
    expect(
      container.querySelector('[role="group"][aria-label="OpenAI"]')
        ?.textContent,
    ).toContain("GPT-5.6 Luna Fast");

    inputText(
      container.querySelector<HTMLInputElement>(
        'input[aria-label="Search models"]',
      )!,
      "OpenAI",
    );
    expect(
      [...container.querySelectorAll('[role="group"]')].map((group) =>
        group.getAttribute("aria-label"),
      ),
    ).toEqual(["OpenAI"]);
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(2);
  });

  it("keeps a missing provider's tab and shows its install command", () => {
    availability.probed = true;
    availability.unavailable.add("antigravity");
    setHarnessModels("antigravity", [
      {
        id: "antigravity:gemini-3.8-flash",
        harness: "antigravity",
        name: "Gemini 3.8 Flash",
        nativeId: "gemini-3.8-flash",
      },
    ]);

    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "claude",
          model: "claude:opus-5",
          values: {},
          hideSettings: true,
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
        .click(),
    );
    const tab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="Antigravity, unavailable"]',
    )!;
    expect(tab).not.toBeNull();
    expect(tab.getAttribute("title")).toContain("antigravity CLI not found");

    act(() => tab.click());
    const options = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ];
    expect(options).toHaveLength(1);
    expect(options[0].disabled).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "antigravity CLI not found",
    );
  });

  it("groups omp models by provider in keyboard order", () => {
    setHarnessModels("omp", [
      {
        id: "omp:anthropic/claude-sonnet-5",
        harness: "omp",
        name: "Claude Sonnet 5",
        nativeId: "anthropic/claude-sonnet-5",
        provider: { id: "anthropic", name: "Anthropic" },
      },
      {
        id: "omp:github-copilot/claude-sonnet-5",
        harness: "omp",
        name: "Claude Sonnet 5",
        nativeId: "github-copilot/claude-sonnet-5",
        provider: { id: "github-copilot", name: "GitHub Copilot" },
      },
      {
        id: "omp:anthropic/claude-opus-5",
        harness: "omp",
        name: "Claude Opus 5",
        nativeId: "anthropic/claude-opus-5",
        provider: { id: "anthropic", name: "Anthropic" },
      },
    ]);
    const onChange = vi.fn();

    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "omp",
          model: "omp:anthropic/claude-sonnet-5",
          values: {},
          hideSettings: true,
          onChange,
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
        .click(),
    );
    expect(
      [...container.querySelectorAll('[role="group"]')].map((group) =>
        group.getAttribute("aria-label"),
      ),
    ).toEqual(["Anthropic", "GitHub Copilot"]);
    const options = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ];
    expect(options.map((option) => option.getAttribute("aria-label"))).toEqual([
      "Claude Sonnet 5, Anthropic",
      "Claude Opus 5, Anthropic",
      "Claude Sonnet 5, GitHub Copilot",
    ]);
    options[0].focus();
    keyDown(options[0], "ArrowDown");
    keyDown(options[0], "Enter");
    expect(onChange).toHaveBeenCalledWith("omp", "omp:anthropic/claude-opus-5");
  });

  it("names the source of same-name favorites from different providers", () => {
    setHarnessModels("cursor", [
      {
        id: "cursor:auto",
        harness: "cursor",
        name: "Auto",
        nativeId: "auto",
      },
      {
        id: "cursor:muse-spark-1.3",
        harness: "cursor",
        name: "Muse Spark 1.3",
        nativeId: "muse-spark-1.3",
      },
    ]);
    setHarnessModels("opencode", [
      {
        id: "opencode:opencode-go/muse-spark-1.3",
        harness: "opencode",
        name: "Muse Spark 1.3",
        nativeId: "opencode-go/muse-spark-1.3",
        provider: { id: "opencode-go", name: "OpenCode Go" },
      },
    ]);
    localStorage.setItem(
      "vibegrid.favoriteModels",
      JSON.stringify([
        "cursor:auto",
        "cursor:muse-spark-1.3",
        "opencode:opencode-go/muse-spark-1.3",
      ]),
    );

    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "cursor",
          model: "cursor:auto",
          values: {},
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => trigger.click());
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);
    const favoritesTab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="Favorites"]',
    )!;
    act(() => favoritesTab.click());

    const options = [...container.querySelectorAll('[role="option"]')].map(
      (option) => option.getAttribute("aria-label"),
    );
    expect(options).toEqual([
      "Auto, Cursor",
      "Muse Spark 1.3, Cursor",
      "Muse Spark 1.3, OpenCode Go",
    ]);
  });

  it("can move effort into a dedicated composer control", () => {
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(
          "div",
          null,
          createElement(ModelPicker, {
            harness: "grok",
            model: "grok:grok-4.6",
            values: { effort: "high" },
            hideSettings: true,
            onChange: vi.fn(),
            onSettingsChange,
          }),
          createElement(ModelControlPills, {
            harness: "grok",
            model: "grok:grok-4.6",
            values: { effort: "high" },
            onSettingsChange,
          }),
        ),
      ),
    );

    const modelTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Grok Build Grok 4.6"]',
    )!;
    expect(modelTrigger.textContent).toBe("Grok 4.6");
    act(() => modelTrigger.click());
    expect(
      [...container.querySelectorAll<HTMLButtonElement>("button")].some(
        (button) => button.textContent?.startsWith("Effort"),
      ),
    ).toBe(false);

    const effortTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Effort: High"]',
    )!;
    expect(effortTrigger.textContent).toBe("High");
    expect(effortTrigger.querySelector("svg")).not.toBeNull();
    act(() => effortTrigger.click());
    const effortMenu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Effort"]',
    )!;
    expect(effortMenu).not.toBeNull();
    keyDown(effortMenu, "ArrowUp");
    keyDown(effortMenu, "Enter");
    expect(onSettingsChange).toHaveBeenCalledWith({ effort: "xhigh" });
  });

  it("supports Home and End in a dedicated setting menu", () => {
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "grok",
          model: "grok:grok-4.6",
          values: { effort: "high" },
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Effort: High"]')!
        .click(),
    );
    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Effort"]',
    )!;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    );
    keyDown(menu, "Home");
    expect(items[0].className).toContain("bg-selection");
    keyDown(menu, "End");
    expect(items[items.length - 1].className).toContain("bg-selection");
  });

  it("clamps the active option when an open setting menu shrinks", () => {
    const model = {
      id: "grok:dynamic-effort",
      harness: "grok" as const,
      name: "Dynamic Effort",
      nativeId: "dynamic-effort",
      settings: [
        {
          id: "effort",
          label: "Effort",
          kind: "select" as const,
          value: "low",
          options: [
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ],
        },
      ],
    };
    setHarnessModels("grok", [model]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "grok",
          model: model.id,
          values: { effort: "low" },
          onSettingsChange,
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Effort: Low"]')!
        .click(),
    );
    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Effort"]',
    )!;
    keyDown(menu, "End");
    expect(menu.querySelectorAll('[role="menuitemradio"]')).toHaveLength(3);

    act(() =>
      setHarnessModels("grok", [
        {
          ...model,
          settings: [
            {
              ...model.settings[0],
              options: [
                { value: "low", label: "Low" },
                { value: "high", label: "High" },
              ],
            },
          ],
        },
      ]),
    );
    const activeId = menu.getAttribute("aria-activedescendant")!;
    expect(document.getElementById(activeId)).not.toBeNull();
    expect(menu.contains(document.getElementById(activeId))).toBe(true);
    keyDown(menu, "Enter");
    expect(onSettingsChange).toHaveBeenCalledWith({ effort: "high" });
  });

  it("omits the active descendant when an open setting menu becomes empty", () => {
    const model = {
      id: "grok:empty-effort",
      harness: "grok" as const,
      name: "Empty Effort",
      nativeId: "empty-effort",
      settings: [
        {
          id: "effort",
          label: "Effort",
          kind: "select" as const,
          value: "low",
          options: [
            { value: "low", label: "Low" },
            { value: "high", label: "High" },
          ],
        },
      ],
    };
    setHarnessModels("grok", [model]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "grok",
          model: model.id,
          values: { effort: "low" },
          onSettingsChange,
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Effort: Low"]')!
        .click(),
    );
    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Effort"]',
    )!;
    keyDown(menu, "End");

    act(() =>
      setHarnessModels("grok", [
        { ...model, settings: [{ ...model.settings[0], options: [] }] },
      ]),
    );
    expect(menu.querySelectorAll('[role="menuitemradio"]')).toHaveLength(0);
    expect(menu.getAttribute("aria-activedescendant")).toBeNull();
    keyDown(menu, "ArrowDown");
    keyDown(menu, "ArrowUp");
    keyDown(menu, "Home");
    keyDown(menu, "End");
    keyDown(menu, "Enter");
    keyDown(menu, " ");
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it("opens the model list with no intermediate menu when settings live beside the picker", () => {
    setHarnessModels("cursor", [
      {
        id: "cursor:composer-2.5",
        harness: "cursor",
        name: "Composer 2.5",
        nativeId: "composer-2.5",
        settings: [
          {
            id: "fast",
            label: "Fast",
            kind: "toggle",
            value: "false",
            options: [
              { value: "false", label: "Off" },
              { value: "true", label: "On" },
            ],
          },
        ],
      },
    ]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(
          "div",
          null,
          createElement(ModelPicker, {
            harness: "cursor",
            model: "cursor:composer-2.5",
            values: { fast: "false" },
            hideSettings: true,
            onChange: vi.fn(),
            onSettingsChange,
          }),
          createElement(ModelControlPills, {
            harness: "cursor",
            model: "cursor:composer-2.5",
            values: { fast: "false" },
            onSettingsChange,
          }),
        ),
      ),
    );

    const modelTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]',
    )!;
    act(() => modelTrigger.click());
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(
      container.querySelector('[role="dialog"][aria-label="Models"]'),
    ).not.toBeNull();

    const fastPill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Fast: Off"]',
    )!;
    expect(fastPill.getAttribute("aria-pressed")).toBe("false");
    act(() => fastPill.click());
    expect(onSettingsChange).toHaveBeenCalledWith({ fast: "true" });
  });

  it("focuses the model search when the models submenu opens", async () => {
    setHarnessModels("cursor", [
      {
        id: "cursor:composer-2.5",
        harness: "cursor",
        name: "Composer 2.5",
        nativeId: "composer-2.5",
        settings: [],
      },
    ]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "cursor",
          model: "cursor:composer-2.5",
          values: {},
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const modelTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => modelTrigger.click());
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);

    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

    const search = container.querySelector<HTMLInputElement>(
      'input[aria-label="Search models"]',
    )!;
    expect(document.activeElement).toBe(search);
  });

  it("renders the OpenCode variant as a beside-picker pill", () => {
    setHarnessModels("opencode", [
      {
        id: "opencode:some-cloud/spark-1",
        harness: "opencode",
        name: "Spark 1",
        nativeId: "some-cloud/spark-1",
        provider: { id: "some-cloud", name: "Some Cloud" },
        settings: [
          {
            id: "variant",
            label: "Variant",
            kind: "select",
            value: "high",
            options: [
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
              { value: "xhigh", label: "Extra High" },
            ],
          },
        ],
      },
    ]);
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "opencode",
          model: "opencode:some-cloud/spark-1",
          values: { variant: "high" },
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const variantPill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Variant: High"]',
    )!;
    expect(variantPill.textContent).toBe("High");
    act(() => variantPill.click());
    expect(
      container.querySelector('[role="menu"][aria-label="Variant"]'),
    ).not.toBeNull();
  });

  it.each(["pi", "omp"] as const)(
    "shows an effort icon for %s thinking levels",
    (harness) => {
      const model = `${harness}:gpt-5.4-mini`;
      setHarnessModels(harness, [
        {
          id: model,
          harness,
          name: "GPT-5.4 mini",
          nativeId: "gpt-5.4-mini",
          settings: [
            {
              id: "thinking",
              label: "Thinking",
              kind: "select",
              value: "xhigh",
              options: [
                { value: "high", label: "High" },
                { value: "xhigh", label: "Extra High" },
              ],
            },
          ],
        },
      ]);

      act(() =>
        root.render(
          createElement(ModelControlPills, {
            harness,
            model,
            values: { thinking: "xhigh" },
            onSettingsChange: vi.fn(),
          }),
        ),
      );

      const effortPill = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Thinking: Extra High"]',
      )!;
      expect(effortPill.textContent).toBe("Extra High");
      expect(effortPill.querySelectorAll("svg")).toHaveLength(2);
    },
  );

  it("shows a speed icon on the service-tier pill", () => {
    setHarnessModels("codex", [
      {
        id: "codex:gpt-5.6-luna",
        harness: "codex",
        name: "GPT-5.6 Luna",
        nativeId: "gpt-5.6-luna",
        settings: [
          {
            id: "serviceTier",
            label: "Service Tier",
            kind: "select",
            value: "default",
            options: [
              { value: "default", label: "Standard" },
              { value: "fast", label: "Fast" },
            ],
          },
        ],
      },
    ]);

    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-luna",
          values: { serviceTier: "default" },
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const serviceTierPill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Service Tier: Standard"]',
    )!;
    expect(serviceTierPill.textContent).toBe("Standard");
    expect(serviceTierPill.querySelectorAll("svg")).toHaveLength(2);
  });

  it.each([
    {
      harness: "codex" as const,
      modelId: "codex:gpt-5.6",
      settingId: "reasoningEffort",
      settingLabel: "Reasoning",
      values: { reasoningEffort: "high" },
    },
    {
      harness: "opencode" as const,
      modelId: "opencode:spark/spark-1",
      settingId: "variant",
      settingLabel: "Variant",
      values: { variant: "high" },
    },
    {
      harness: "claude" as const,
      modelId: "claude:opus",
      settingId: "effort",
      settingLabel: "Effort",
      values: { effort: "high" },
    },
    {
      harness: "cursor" as const,
      modelId: "cursor:gpt-5",
      settingId: "effort",
      settingLabel: "Effort",
      values: { effort: "high" },
    },
  ])(
    "shimmers max and ultra effort options for $harness",
    ({ harness, modelId, settingId, settingLabel, values }) => {
      const effortOptions = [
        { value: "low", label: "Low" },
        { value: "high", label: "High" },
        { value: "max", label: "Max" },
        { value: "ultra", label: "Ultra" },
      ];
      setHarnessModels(harness, [
        {
          id: modelId,
          harness,
          name: "Test model",
          nativeId: modelId.split(":")[1] ?? modelId,
          settings: [
            {
              id: settingId,
              label: settingLabel,
              kind: "select",
              value: "high",
              options: effortOptions,
            },
          ],
        },
      ]);

      act(() =>
        root.render(
          createElement(ModelControlPills, {
            harness,
            model: modelId,
            values,
            onSettingsChange: vi.fn(),
          }),
        ),
      );

      const effortPill = container.querySelector<HTMLButtonElement>(
        `button[aria-label="${settingLabel}: High"]`,
      )!;
      act(() => effortPill.click());

      expect(
        container.querySelectorAll('[data-effort-tone="max"]'),
      ).toHaveLength(1);
      expect(
        container.querySelectorAll('[data-effort-tone="ultra"]'),
      ).toHaveLength(1);
      expect(
        container.querySelector('[data-effort-tone="max"] .codex-effort-tile'),
      ).not.toBeNull();
      if (harness === "codex") {
        expect(
          container.querySelectorAll(
            '[data-effort-tone="max"] .codex-effort-tile',
          ),
        ).toHaveLength(160);
        const filledTiles = container.querySelectorAll(
          '[data-effort-tone="max"] .codex-effort-tile--filled',
        );
        expect(filledTiles.length).toBeGreaterThanOrEqual(96);
        expect(filledTiles.length).toBeLessThanOrEqual(112);
      }
      const high = [
        ...container.querySelectorAll<HTMLButtonElement>(
          '[role="menuitemradio"]',
        ),
      ].find((button) => button.textContent === "High")!;
      expect(high.classList.contains("codex-effort-option")).toBe(false);
    },
  );

  it("groups the service tier inside the effort popover", () => {
    setHarnessModels("codex", [
      {
        id: "codex:gpt-5.6-sol",
        harness: "codex",
        name: "GPT-5.6 Sol",
        nativeId: "gpt-5.6-sol",
        settings: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            kind: "select",
            value: "high",
            options: [
              { value: "high", label: "High" },
              { value: "xhigh", label: "Extra High" },
            ],
          },
          {
            id: "serviceTier",
            label: "Service Tier",
            kind: "select",
            value: "default",
            options: [
              { value: "default", label: "Standard" },
              { value: "fast", label: "Fast" },
            ],
          },
        ],
      },
    ]);
    const onSettingsChange = vi.fn();

    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { reasoningEffort: "high", serviceTier: "default" },
          onSettingsChange,
        }),
      ),
    );

    expect(
      container.querySelector('button[aria-label="Service Tier: Standard"]'),
    ).toBeNull();
    const effortPill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Reasoning: High"]',
    )!;
    act(() => effortPill.click());

    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Reasoning and Service Tier"]',
    )!;
    expect(menu.querySelector('[role="separator"]')).not.toBeNull();
    expect(
      menu.querySelector('[role="group"][aria-label="Reasoning"]'),
    ).not.toBeNull();
    const serviceTierGroup = menu.querySelector<HTMLElement>(
      '[role="group"][aria-label="Service Tier"]',
    )!;
    expect(serviceTierGroup.textContent).toContain("Standard");
    expect(serviceTierGroup.textContent).toContain("Fast");

    const fast = [...serviceTierGroup.querySelectorAll("button")].find(
      (button) => button.textContent === "Fast",
    )!;
    act(() => fast.click());
    expect(onSettingsChange).toHaveBeenCalledWith({
      reasoningEffort: "high",
      serviceTier: "fast",
    });
  });

  it("groups fast mode inside the effort popover", () => {
    setHarnessModels("claude", [
      {
        id: "claude:opus-5",
        harness: "claude",
        name: "Opus 5",
        nativeId: "claude-opus-5",
        settings: [
          {
            id: "effort",
            label: "Reasoning",
            kind: "select",
            value: "high",
            options: [
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
            ],
          },
          {
            id: "fast",
            label: "Fast",
            kind: "toggle",
            value: "false",
            options: [
              { value: "false", label: "Off" },
              { value: "true", label: "On" },
            ],
          },
        ],
      },
    ]);
    const onSettingsChange = vi.fn();

    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "claude",
          model: "claude:opus-5",
          values: { effort: "high", fast: "false" },
          onSettingsChange,
        }),
      ),
    );

    expect(
      container.querySelector('button[aria-label="Fast: Off"]'),
    ).toBeNull();
    const effortPill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Effort: High"]',
    )!;
    act(() => effortPill.click());

    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Effort and Fast"]',
    )!;
    const fastGroup = menu.querySelector<HTMLElement>(
      '[role="group"][aria-label="Fast"]',
    )!;
    expect(fastGroup.textContent).toContain("Off");
    expect(fastGroup.textContent).toContain("On");

    const on = [...fastGroup.querySelectorAll("button")].find(
      (button) => button.textContent === "On",
    )!;
    act(() => on.click());
    expect(onSettingsChange).toHaveBeenCalledWith({
      effort: "high",
      fast: "true",
    });
  });

  it("opens the model list directly when settings live beside the picker", async () => {
    setHarnessModels("cursor", [
      {
        id: "cursor:composer-2.5",
        harness: "cursor",
        name: "Composer 2.5",
        nativeId: "composer-2.5",
        settings: [
          {
            id: "fast",
            label: "Fast",
            kind: "toggle",
            value: "false",
            options: [
              { value: "false", label: "Off" },
              { value: "true", label: "On" },
            ],
          },
        ],
      },
    ]);
    const onChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "cursor",
          model: "cursor:composer-2.5",
          values: { fast: "false" },
          hideSettings: true,
          onChange,
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const modelTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]',
    )!;
    act(() => modelTrigger.click());
    expect(container.querySelector('[role="menu"]')).toBeNull();
    const flyout = container.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Models"]',
    )!;
    expect(flyout).not.toBeNull();
    expect(flyout.textContent).toContain("Composer 2.5");

    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(document.activeElement).toBe(
      flyout.querySelector('input[aria-label="Search models"]'),
    );

    const selected = flyout.querySelector<HTMLButtonElement>(
      '[role="option"][aria-selected="true"]',
    )!;
    act(() => selected.click());
    expect(onChange).toHaveBeenCalledWith("cursor", "cursor:composer-2.5");
  });

  it.each(["Enter", " "])(
    "picks the highlighted model on %s even when focus sits on another row",
    (key) => {
      setHarnessModels("cursor", [
        {
          id: "cursor:first",
          harness: "cursor",
          name: "First",
          nativeId: "first",
        },
        {
          id: "cursor:second",
          harness: "cursor",
          name: "Second",
          nativeId: "second",
        },
      ]);
      const onChange = vi.fn();
      act(() =>
        root.render(
          createElement(ModelPicker, {
            harness: "cursor",
            model: "cursor:first",
            values: {},
            hideSettings: true,
            onChange,
            onSettingsChange: vi.fn(),
          }),
        ),
      );

      const modelTrigger = container.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="dialog"]',
      )!;
      act(() => modelTrigger.click());
      const options = [
        ...container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
      ];
      expect(options).toHaveLength(2);
      options[0].focus();
      keyDown(options[0], "ArrowDown");
      keyDown(options[0], key);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("cursor", "cursor:second");
    },
  );

  it.each(["Enter", " "])(
    "picks the focused model on %s when focus moves without arrow keys",
    (key) => {
      setHarnessModels("cursor", [
        {
          id: "cursor:first",
          harness: "cursor",
          name: "First",
          nativeId: "first",
        },
        {
          id: "cursor:second",
          harness: "cursor",
          name: "Second",
          nativeId: "second",
        },
      ]);
      const onChange = vi.fn();
      act(() =>
        root.render(
          createElement(ModelPicker, {
            harness: "cursor",
            model: "cursor:first",
            values: {},
            hideSettings: true,
            onChange,
            onSettingsChange: vi.fn(),
          }),
        ),
      );

      const modelTrigger = container.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="dialog"]',
      )!;
      act(() => modelTrigger.click());
      const options = [
        ...container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
      ];
      act(() => options[1].focus());
      keyDown(options[1], key);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("cursor", "cursor:second");
    },
  );

  it("leaves favorite toggles to native activation on Enter", () => {
    setHarnessModels("cursor", [
      {
        id: "cursor:first",
        harness: "cursor",
        name: "First",
        nativeId: "first",
      },
      {
        id: "cursor:second",
        harness: "cursor",
        name: "Second",
        nativeId: "second",
      },
    ]);
    const onChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "cursor",
          model: "cursor:first",
          values: {},
          hideSettings: true,
          onChange,
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const modelTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]',
    )!;
    act(() => modelTrigger.click());
    const star = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Add to favorites"]',
    )!;
    star.focus();
    keyDown(star, "Enter");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("returns to the selected model's harness when reopened", () => {
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "grok",
          model: "grok:grok-4.6",
          values: { effort: "high" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => trigger.click());
    let modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);

    const openCodeTab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="OpenCode"]',
    )!;
    hover(openCodeTab);
    expect(openCodeTab.getAttribute("aria-selected")).toBe("true");

    act(() => trigger.click());
    act(() => trigger.click());
    modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);

    expect(
      container
        .querySelector('[role="tab"][aria-label="Grok Build"]')
        ?.getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("quick-switches between recently used models on right-click", () => {
    saveRecentModelChoice("claude", "claude:opus-5");
    saveRecentModelChoice("cursor", "cursor:composer-2.5");
    const onChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "grok",
          model: "grok:grok-4.6",
          values: { effort: "high" },
          hotkeys: true,
          onChange,
          onSettingsChange: vi.fn(),
        }),
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    contextMenu(trigger);

    const recentMenu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Recently used models"]',
    )!;
    expect(recentMenu.dataset.anchorElement).toBe("true");
    expect(recentMenu.dataset.side).toBe("top");
    const recentItems = [
      ...recentMenu.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]',
      ),
    ];
    expect(recentItems).toHaveLength(3);
    const grokModel = recentItems.find((item) =>
      item.textContent?.includes("Grok 4.6"),
    )!;
    const claudeModel = recentItems.find((item) =>
      item.textContent?.includes("Opus 5"),
    )!;
    const cursorModel = recentItems.find((item) =>
      item.textContent?.includes("Composer 2.5"),
    )!;
    expect(cursorModel.textContent).toContain("Cursor");
    expect(cursorModel.querySelector("svg")).not.toBeNull();

    trigger.focus();
    expect(grokModel.className).toContain("bg-selection");
    keyDown(trigger, "ArrowUp");
    expect(claudeModel.className).toContain("bg-selection");
    keyDown(trigger, "ArrowDown");
    expect(grokModel.className).toContain("bg-selection");
    keyDown(trigger, "ArrowDown");
    expect(cursorModel.className).toContain("bg-selection");
    keyDown(trigger, "Home");
    expect(recentItems[0].className).toContain("bg-selection");
    expect(cursorModel.className).toContain("bg-selection");
    keyDown(trigger, "End");
    expect(recentItems[recentItems.length - 1].className).toContain(
      "bg-selection",
    );
    expect(grokModel.className).toContain("bg-selection");
    keyDown(trigger, "Home");

    keyDown(trigger, "Enter");
    expect(onChange).toHaveBeenCalledWith("cursor", "cursor:composer-2.5");
    expect(
      container.querySelector(
        '[role="menu"][aria-label="Recently used models"]',
      ),
    ).toBeNull();

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: ".",
          code: "Period",
          metaKey: true,
          bubbles: true,
        }),
      );
    });
    expect(
      container.querySelector(
        '[role="menu"][aria-label="Recently used models"]',
      ),
    ).not.toBeNull();
    expect(
      container.querySelector('[role="menu"][aria-label="Model and settings"]'),
    ).toBeNull();
  });
  it("omits the active descendant for an empty combined settings submenu", () => {
    setHarnessModels("grok", [
      {
        id: "grok:empty-settings",
        harness: "grok",
        name: "Empty Settings",
        nativeId: "empty-settings",
        settings: [
          {
            id: "effort",
            label: "Effort",
            kind: "select",
            value: "low",
            options: [],
          },
        ],
      },
    ]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "grok",
          model: "grok:empty-settings",
          values: { effort: "low" },
          onChange: vi.fn(),
          onSettingsChange,
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => trigger.click());
    const row = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Effort"))!;
    hover(row);
    const submenu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Effort"]',
    )!;
    expect(submenu.querySelectorAll('[role="menuitemradio"]')).toHaveLength(0);
    expect(submenu.getAttribute("aria-activedescendant")).toBeNull();
    keyDown(submenu, "ArrowDown");
    keyDown(submenu, "ArrowUp");
    keyDown(submenu, "Home");
    keyDown(submenu, "End");
    keyDown(submenu, "Enter");
    keyDown(submenu, " ");
    expect(onSettingsChange).not.toHaveBeenCalled();
  });
});

const ULTRAFAST_MODEL = {
  id: "codex:gpt-5.6-sol",
  harness: "codex" as const,
  name: "GPT-5.6 Sol",
  nativeId: "gpt-5.6-sol",
  settings: [
    {
      id: "serviceTier",
      label: "Service Tier",
      kind: "select" as const,
      value: "default",
      options: [
        { value: "default", label: "Standard" },
        { value: "fast", label: "Fast", description: "Faster, more usage" },
        {
          value: "ultrafast",
          label: "Ultrafast",
          description: "Fastest responses for latency-sensitive work",
        },
      ],
    },
  ],
};

describe("codex ultrafast speed trio", () => {
  it("renders Standard/Fast/Ultrafast with descriptions instead of the raw select", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "default" },
          onSettingsChange,
        }),
      ),
    );

    const pill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Speed: Standard"]',
    )!;
    expect(pill).not.toBeNull();
    expect(pill.querySelector("[data-ultrafast-badge]")).toBeNull();
    act(() => pill.click());

    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Speed"]',
    )!;
    const options = [
      ...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    ];
    expect(options.map((option) => option.textContent)).toEqual([
      "StandardDefault speed",
      "FastFaster, more usage",
      "UltrafastFastest responses for latency-sensitive work",
    ]);
    expect(options[0].getAttribute("aria-checked")).toBe("true");

    const ultrafast = options.find((option) =>
      option.textContent?.startsWith("Ultrafast"),
    )!;
    act(() => ultrafast.click());
    expect(onSettingsChange).toHaveBeenCalledWith({ serviceTier: "ultrafast" });
  });

  it("omits Fast for ultrafast-only models but keeps Standard", () => {
    setHarnessModels("codex", [
      {
        ...ULTRAFAST_MODEL,
        settings: [
          {
            id: "serviceTier",
            label: "Service Tier",
            kind: "select",
            value: "default",
            options: [
              { value: "default", label: "Standard" },
              { value: "ultrafast", label: "Ultrafast" },
            ],
          },
        ],
      },
    ]);
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "default" },
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const pill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Speed: Standard"]',
    )!;
    act(() => pill.click());
    const options = [
      ...container.querySelectorAll('[role="menuitemradio"]'),
    ].map((option) => option.textContent);
    expect(options).toEqual([
      "StandardDefault speed",
      "UltrafastThe fastest available responses for latency-sensitive work.",
    ]);
  });

  it("shows the stacked-bolt badge on the pill and trigger when ultrafast is selected", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "ultrafast" },
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const pill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Speed: Ultrafast"]',
    )!;
    expect(pill.querySelector("[data-ultrafast-badge]")).not.toBeNull();
    expect(pill.querySelectorAll("svg")).toHaveLength(2);

    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "ultrafast" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.getAttribute("aria-label")).toContain("Ultrafast");
    expect(trigger.getAttribute("title")).toContain("Ultrafast");
    expect(trigger.querySelector("[data-ultrafast-badge]")).not.toBeNull();
  });

  it("does not badge ultrafast values the model does not advertise", () => {
    setHarnessModels("codex", [
      {
        ...ULTRAFAST_MODEL,
        settings: [
          {
            id: "serviceTier",
            label: "Service Tier",
            kind: "select",
            value: "default",
            options: [
              { value: "default", label: "Standard" },
              { value: "fast", label: "Fast" },
            ],
          },
        ],
      },
    ]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "ultrafast" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.querySelector("[data-ultrafast-badge]")).toBeNull();
    expect(trigger.getAttribute("aria-label")).not.toContain("Ultrafast");
  });

  it("groups the Speed trio inside the effort popover", () => {
    setHarnessModels("codex", [
      {
        ...ULTRAFAST_MODEL,
        settings: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            kind: "select",
            value: "high",
            options: [
              { value: "high", label: "High" },
              { value: "xhigh", label: "Extra High" },
            ],
          },
          ...ULTRAFAST_MODEL.settings,
        ],
      },
    ]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { reasoningEffort: "high", serviceTier: "default" },
          onSettingsChange,
        }),
      ),
    );
    const effortPill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Reasoning: High"]',
    )!;
    act(() => effortPill.click());
    const menu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Reasoning and Speed"]',
    )!;
    const speedGroup = menu.querySelector<HTMLElement>(
      '[role="group"][aria-label="Speed"]',
    )!;
    expect(speedGroup.textContent).toContain("Standard");
    expect(speedGroup.textContent).toContain("Fast");
    expect(speedGroup.textContent).toContain("Ultrafast");
    const ultrafast = [...speedGroup.querySelectorAll("button")].find(
      (button) => button.textContent?.startsWith("Ultrafast"),
    )!;
    act(() => ultrafast.click());
    expect(onSettingsChange).toHaveBeenCalledWith({
      reasoningEffort: "high",
      serviceTier: "ultrafast",
    });
  });

  it("strips a legacy fast flag when a speed is picked", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    const onSettingsChange = vi.fn();
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { fast: "true", serviceTier: "ultrafast" },
          onSettingsChange,
        }),
      ),
    );
    const pill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Speed: Ultrafast"]',
    )!;
    act(() => pill.click());
    const standard = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]',
      ),
    ].find((option) => option.textContent?.startsWith("Standard"))!;
    act(() => standard.click());
    expect(onSettingsChange).toHaveBeenCalledWith({ serviceTier: "default" });
  });

  it("renders the Speed submenu in the combined picker menu", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "ultrafast" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => trigger.click());
    const speedRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Speed"))!;
    expect(speedRow.textContent).toContain("Ultrafast");
    hover(speedRow);
    const submenu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Speed"]',
    )!;
    const options = [...submenu.querySelectorAll('[role="menuitemradio"]')];
    const labels = options.map((option) => option.textContent ?? "");
    expect(labels.some((text) => text.startsWith("Standard"))).toBe(true);
    expect(labels.some((text) => text.startsWith("Fast"))).toBe(true);
    expect(labels.some((text) => text.startsWith("Ultrafast"))).toBe(true);
    expect(
      options
        .find((option) => option.textContent?.startsWith("Ultrafast"))
        ?.getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("gives the settings submenu its own focus and keyboard navigation", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "ultrafast" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    act(() => trigger.click());
    const speedRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Speed"))!;
    hover(speedRow);
    const submenu = container.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Speed"]',
    )!;
    const options = [
      ...submenu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    ];

    expect(submenu.dataset.autoFocus).toBe("true");
    expect(submenu.tabIndex).toBe(-1);
    expect(submenu.getAttribute("aria-activedescendant")).toBe(options[2].id);

    keyDown(submenu, "Home");
    expect(submenu.getAttribute("aria-activedescendant")).toBe(options[0].id);
    keyDown(submenu, "ArrowDown");
    expect(submenu.getAttribute("aria-activedescendant")).toBe(options[1].id);
  });
});

describe("per-account codex catalogs", () => {
  const WORK_MODEL = {
    id: "codex:gpt-5.6-work",
    harness: "codex" as const,
    name: "GPT-5.6 Work",
    nativeId: "gpt-5.6-work",
    settings: [
      {
        id: "serviceTier",
        label: "Service Tier",
        kind: "select" as const,
        value: "default",
        options: [
          { value: "default", label: "Standard" },
          { value: "ultrafast", label: "Ultrafast" },
        ],
      },
    ],
  };

  it("resolves the named account's catalog for the pills and picker", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    setHarnessModelsForAccount("codex", "account-work", [WORK_MODEL]);
    act(() =>
      root.render(
        createElement(ModelControlPills, {
          harness: "codex",
          model: "codex:gpt-5.6-work",
          values: { serviceTier: "ultrafast" },
          accountId: "account-work",
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const pill = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Speed: Ultrafast"]',
    )!;
    expect(pill).not.toBeNull();
    expect(pill.querySelector("[data-ultrafast-badge]")).not.toBeNull();

    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-work",
          values: { serviceTier: "ultrafast" },
          accountId: "account-work",
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.textContent).toContain("GPT-5.6 Work");
    act(() => trigger.click());
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);
    const flyout = container.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Models"]',
    )!;
    expect(flyout.textContent).toContain("GPT-5.6 Work");
    expect(flyout.textContent).not.toContain("GPT-5.6 Sol");
  });

  it("keeps the default account's catalog when no account is named", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    setHarnessModelsForAccount("codex", "account-work", [WORK_MODEL]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: { serviceTier: "default" },
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.textContent).toContain("GPT-5.6 Sol");
    act(() => trigger.click());
    const modelRow = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.startsWith("Model"))!;
    hover(modelRow);
    const flyout = container.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Models"]',
    )!;
    expect(flyout.textContent).toContain("GPT-5.6 Sol");
    expect(flyout.textContent).not.toContain("GPT-5.6 Work");
  });

  it("follows the project's selected account and refreshes on switch", () => {
    saveProviderAccount({
      id: "account-work",
      provider: "codex",
      label: "Work",
    });
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    setHarnessModelsForAccount("codex", "account-work", [WORK_MODEL]);
    selectProviderAccount("codex", "/proj", "account-work");
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-work",
          values: { serviceTier: "default" },
          project: "/proj",
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    )!;
    expect(trigger.textContent).toContain("GPT-5.6 Work");

    selectProviderAccount("codex", "/proj", "default");
    act(() => {
      window.dispatchEvent(new Event("vibegrid-provider-accounts-changed"));
    });
    expect(trigger.textContent).not.toContain("GPT-5.6 Work");
  });

  it("shows capability summaries in provider tab tooltips and the header bar", () => {
    setHarnessModels("codex", [ULTRAFAST_MODEL]);
    act(() =>
      root.render(
        createElement(ModelPicker, {
          harness: "codex",
          model: "codex:gpt-5.6-sol",
          values: {},
          hideSettings: true,
          onChange: vi.fn(),
          onSettingsChange: vi.fn(),
        }),
      ),
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
        .click(),
    );

    const codexTab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="Codex"]',
    )!;
    expect(codexTab.getAttribute("title")).toBe(
      "Codex — fork, steering, accounts, account profiles, extra folders",
    );
    expect(
      container.querySelector("[data-provider-capabilities]")?.textContent,
    ).toBe(
      "Codex supports fork, steering, accounts, account profiles, extra folders",
    );

    const kimiTab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="Kimi Code"]',
    )!;
    expect(kimiTab.getAttribute("title")).toBe(
      "Kimi Code — seeded fork, accounts, account profiles",
    );
    act(() => kimiTab.click());
    expect(
      container.querySelector("[data-provider-capabilities]")?.textContent,
    ).toBe("Kimi Code supports seeded fork, accounts, account profiles");

    const favoritesTab = container.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-label="Favorites"]',
    )!;
    act(() => favoritesTab.click());
    expect(container.querySelector("[data-provider-capabilities]")).toBeNull();
  });

  it("scrolls the bounded provider rail, supports vertical rail keys, and displays Alysis loading, refresh, and grouped models", () => {
    const scrollIntoView = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const endRefresh = beginHarnessCatalogRefresh("alysis");
      act(() =>
        root.render(
          createElement(ModelPicker, {
            harness: "alysis",
            model: "alysis:default",
            values: {},
            hideSettings: true,
            onChange: vi.fn(),
            onSettingsChange: vi.fn(),
          }),
        ),
      );
      act(() =>
        container
          .querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
          .click(),
      );

      const flyout = container.querySelector<HTMLElement>(
        '[role="dialog"][aria-label="Models"]',
      )!;
      expect(flyout.style.height).toBe("360px");
      expect(flyout.dataset.maxHeight).toBe("362");

      const rail = container.querySelector<HTMLElement>(
        '[role="tablist"][aria-orientation="vertical"]',
      )!;
      expect(rail.className).toContain("overflow-y-auto");
      expect(rail.className).toContain("model-picker-rail");
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });

      expect(
        container.querySelector("[data-catalog-loading]")?.textContent,
      ).toContain("Loading Alysis Code models");

      const refreshButton = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Refresh Alysis Code models"]',
      )!;
      expect(refreshButton.disabled).toBe(true);

      act(() => {
        setHarnessModels("alysis", [
          {
            id: "alysis:auto",
            harness: "alysis",
            name: "Auto",
            nativeId: "auto",
            provider: { id: "alysis", name: "Alysis" },
          },
          {
            id: "alysis:deepseek-flash",
            harness: "alysis",
            name: "DeepSeek V4.1 Flash",
            nativeId: "deepseek-flash",
            provider: { id: "alysis", name: "Alysis" },
          },
          {
            id: "alysis:openai::gpt-5.4",
            harness: "alysis",
            name: "GPT-5.4",
            nativeId: "openai::gpt-5.4",
            provider: { id: "openai", name: "OpenAI" },
          },
        ]);
        endRefresh();
      });

      expect(container.querySelector("[data-catalog-loading]")).toBeNull();
      expect(
        [...container.querySelectorAll('[role="option"]')].map(
          (option) => option.textContent,
        ),
      ).toEqual(["Auto", "DeepSeek V4.1 Flash", "GPT-5.4"]);
      expect(
        [...container.querySelectorAll('[role="group"]')].map((group) =>
          group.getAttribute("aria-label"),
        ),
      ).toEqual(["Alysis", "OpenAI"]);

      refreshCalls.length = 0;
      const enabledRefresh = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Refresh Alysis Code models"]',
      )!;
      expect(enabledRefresh.disabled).toBe(false);
      act(() => enabledRefresh.click());
      expect(refreshCalls).toContainEqual({
        ids: ["alysis"],
        options: { force: true },
      });

      keyDown(rail, "Home");
      expect(
        container
          .querySelector('[role="tab"][aria-label="Favorites"]')
          ?.getAttribute("aria-selected"),
      ).toBe("true");
      keyDown(rail, "End");
      expect(
        container
          .querySelector('[role="tab"][aria-label="WorkBuddy Code"]')
          ?.getAttribute("aria-selected"),
      ).toBe("true");
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
