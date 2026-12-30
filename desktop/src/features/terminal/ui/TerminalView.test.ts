// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { WebLinksAddon } from "@xterm/addon-web-links";
import type { ILink, ITerminalOptions } from "@xterm/xterm";
import { openUrl } from "@tauri-apps/plugin-opener";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(async () => {}),
}));

const pty = vi.hoisted(() => ({
  spawnPty: vi.fn(async () => {}),
  killPty: vi.fn(async () => {}),
  resizePty: vi.fn(async () => {}),
  writePty: vi.fn(async () => {}),
  subscribePty: vi.fn(
    (
      _id?: string,
      _onData?: (data: Uint8Array) => void,
      _onExit?: (code: number | null) => void,
    ) => () => {},
  ),
  getPtyStatus: vi.fn(async () => ({ foreground: null })),
}));
vi.mock("../../../platform/tauri/pty", () => pty);
const xterm = vi.hoisted(() => ({
  options: [] as ITerminalOptions[],
  instances: [] as { options: ITerminalOptions }[],
  loadAddon: vi.fn(),
  keyHandlers: [] as ((event: KeyboardEvent) => boolean)[],
}));
const search = vi.hoisted(() => ({
  addons: [] as {
    findNext: ReturnType<typeof vi.fn>;
    findPrevious: ReturnType<typeof vi.fn>;
    clearDecorations: ReturnType<typeof vi.fn>;
  }[],
}));
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    findNext = vi.fn(() => true);
    findPrevious = vi.fn(() => true);
    clearDecorations = vi.fn();
    constructor() {
      search.addons.push(this);
    }
  },
}));
vi.mock("../model/terminalLayout", () => ({
  fitTerminal: () => null,
  applyTerminalChrome: () => {},
  resetGridStretch: () => {},
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options: ITerminalOptions;
    constructor(options: ITerminalOptions) {
      this.options = options;
      xterm.options.push(options);
      xterm.instances.push(this);
    }
    parser = { registerOscHandler: () => ({ dispose() {} }) };
    buffer = {
      active: { type: "normal" },
      onBufferChange: () => ({ dispose() {} }),
    };
    open() {}
    loadAddon = xterm.loadAddon;
    focus() {}
    dispose() {}
    write() {}
    writeln() {}
    onData() {
      return { dispose() {} };
    }
    onRender() {
      return { dispose() {} };
    }
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) {
      xterm.keyHandlers.push(handler);
    }
    attachCustomWheelEventHandler() {}
  },
}));
import {
  saveTerminalFontFamily,
  saveTerminalFontSize,
} from "../../settings/model/typography";
import { IS_MAC } from "../../../platform/tauri/platform";
import { TERMINAL_SEARCH_DEBOUNCE_MS } from "../model/terminalSearch";
import {
  INITIAL_INPUT_PAINT_FALLBACK_MS,
  TerminalView,
} from "./TerminalView";

afterEach(() => {
  xterm.options.length = 0;
  xterm.instances.length = 0;
  xterm.keyHandlers.length = 0;
  search.addons.length = 0;
  localStorage.removeItem("vibegrid.terminalFontSize");
  localStorage.removeItem("vibegrid.terminalFontFamily");
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const host = document.createElement("div");
  document.body.appendChild(host);
  return { host, root: createRoot(host) };
}

it("detects plain HTTP(S) URLs and opens them through the addon callback", async () => {
  const { host, root } = setup();
  const { Terminal } =
    await vi.importActual<typeof import("@xterm/xterm")>("@xterm/xterm");
  const terminal = new Terminal({ cols: 200, rows: 1 });
  const registerLinkProvider = vi.spyOn(terminal, "registerLinkProvider");
  let addon: WebLinksAddon | undefined;
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "plain-links",
          cwd: "/tmp",
          active: true,
        }),
      );
    });
    expect(xterm.loadAddon).toHaveBeenCalledTimes(2);
    addon = xterm.loadAddon.mock.calls
      .map(([loaded]) => loaded as WebLinksAddon)
      .find((loaded) => typeof loaded.activate === "function");
    addon.activate(terminal);
    const urls = [
      "http://example.com",
      "https://example.com/path",
      "HTTPS://example.com",
    ];
    const blocked = [
      "file:///tmp/test",
      "javascript:alert(1)",
      "mailto:test@example.com",
      "ftp://example.com",
    ];
    await new Promise<void>((resolve) => {
      terminal.write([...urls, ...blocked].join(" "), resolve);
    });
    const provider = registerLinkProvider.mock.calls[0][0];
    const links = await new Promise<ILink[] | undefined>((resolve) => {
      provider.provideLinks(1, resolve);
    });
    expect(links?.map((link) => link.text)).toEqual(urls);
    for (const link of links!) {
      link.activate(new MouseEvent("click"), link.text);
    }
    expect(vi.mocked(openUrl).mock.calls).toEqual(urls.map((url) => [url]));
    vi.mocked(openUrl).mockClear();
    for (const uri of blocked) {
      links![0].activate(new MouseEvent("click"), uri);
    }
    expect(openUrl).not.toHaveBeenCalled();
  } finally {
    addon?.dispose();
    terminal.dispose();
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("opens only HTTP(S) URLs dispatched by the OSC 8 link handler", async () => {
  const { host, root } = setup();
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "osc-links",
          cwd: "/tmp",
          active: true,
        }),
      );
    });
    const handler = xterm.options[0].linkHandler!;
    const urls = [
      "http://example.com",
      "https://example.com/path",
      "HTTPS://example.com",
    ];
    for (const uri of urls) {
      handler.activate(new MouseEvent("click"), uri, undefined);
    }
    expect(vi.mocked(openUrl).mock.calls).toEqual(urls.map((url) => [url]));
    vi.mocked(openUrl).mockClear();
    for (const uri of [
      "file:///tmp/test",
      "javascript:alert(1)",
      "mailto:test@example.com",
      "ftp://example.com",
    ]) {
      handler.activate(new MouseEvent("click"), uri, undefined);
    }
    expect(openUrl).not.toHaveBeenCalled();
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("does not let StrictMode cleanup kill the replacement shell", async () => {
  const { host, root } = setup();
  try {
    await act(async () => {
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(TerminalView, {
            id: "same-id",
            cwd: "/tmp",
            active: true,
          }),
        ),
      );
    });
    expect(pty.spawnPty).toHaveBeenCalledTimes(1);
    expect(pty.subscribePty).toHaveBeenCalledTimes(1);
    expect(pty.killPty).not.toHaveBeenCalled();
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
  expect(pty.killPty).toHaveBeenCalledTimes(1);
});

it("waits for a pending same-id startup and cleanup before starting again", async () => {
  const { host, root } = setup();
  const operations: string[] = [];
  let releaseSpawn!: () => void;
  pty.subscribePty.mockImplementation(() => {
    operations.push("subscribe");
    return () => {
      operations.push("unsubscribe");
    };
  });
  pty.spawnPty
    .mockImplementationOnce(() => {
      operations.push("spawn old");
      return new Promise<void>((resolve) => {
        releaseSpawn = resolve;
      });
    })
    .mockImplementationOnce(async () => {
      operations.push("spawn replacement");
    });
  pty.killPty.mockImplementation(async () => {
    operations.push("kill");
  });
  const view = (key: string) =>
    createElement(TerminalView, {
      key,
      id: "moved",
      cwd: "/tmp",
      active: true,
    });
  try {
    await act(async () => {
      root.render(view("dock"));
    });
    await act(async () => {
      root.render(view("pane"));
    });
    expect(operations).toEqual(["subscribe", "spawn old"]);
    await act(async () => {
      releaseSpawn();
    });
    expect(operations).toEqual([
      "subscribe",
      "spawn old",
      "unsubscribe",
      "kill",
      "subscribe",
      "spawn replacement",
    ]);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("does not hold a different terminal behind another one's teardown", async () => {
  const { host, root } = setup();
  pty.spawnPty.mockImplementationOnce(() => new Promise<void>(() => {}));
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, { id: "first", cwd: "/tmp", active: true }),
      );
    });
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "second",
          cwd: "/tmp",
          active: true,
        }),
      );
    });
    expect(pty.spawnPty).toHaveBeenCalledTimes(2);
    expect(pty.spawnPty).toHaveBeenLastCalledWith("second", "/tmp", 80, 24);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("uses the terminal-specific font stack", async () => {
  const { host, root } = setup();
  const stack = '"Test Nerd Font", monospace';
  document.documentElement.style.setProperty("--font-terminal", stack);
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, { id: "font", cwd: "/tmp", active: true }),
      );
    });
    expect(xterm.options[0]?.fontFamily).toBe(stack);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    document.documentElement.style.removeProperty("--font-terminal");
  }
});

it("starts with the saved terminal size and family", async () => {
  const { host, root } = setup();
  localStorage.setItem("vibegrid.terminalFontSize", "15");
  localStorage.setItem("vibegrid.terminalFontFamily", "'Iosevka', monospace");
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, { id: "type", cwd: "/tmp", active: true }),
      );
    });
    expect(xterm.options[0]?.fontSize).toBe(15);
    expect(xterm.options[0]?.fontFamily).toBe("'Iosevka', monospace");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("applies typography changes to a terminal that is already open", async () => {
  const { host, root } = setup();
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "retune",
          cwd: "/tmp",
          active: true,
        }),
      );
    });
    const terminal = xterm.instances.at(-1)!;
    expect(terminal.options.fontSize).toBe(12);

    await act(async () => {
      saveTerminalFontSize(18);
      saveTerminalFontFamily("Menlo");
    });

    expect(terminal.options.fontSize).toBe(18);
    expect(terminal.options.fontFamily).toBe("Menlo");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

const flushStart = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

it("reports ready once the launched harness paints, not when the line is typed", async () => {
  const { host, root } = setup();
  const onReady = vi.fn();
  const encoder = new TextEncoder();
  let feed!: (data: Uint8Array) => void;
  pty.subscribePty.mockImplementationOnce((_id, onData) => {
    feed = onData!;
    return () => {};
  });
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "fleet-pane",
          cwd: "/tmp",
          active: true,
          initialInput: "clear; claude --dangerously-skip-permissions\r",
          onReady,
        }),
      );
    });
    await flushStart();
    expect(pty.writePty).toHaveBeenCalledTimes(1);
    expect(pty.writePty).toHaveBeenCalledWith(
      "fleet-pane",
      "clear; claude --dangerously-skip-permissions\r",
    );
    expect(onReady).not.toHaveBeenCalled();
    await act(async () => {
      feed(encoder.encode("clear; claude\r\n"));
    });
    expect(onReady).not.toHaveBeenCalled();
    await act(async () => {
      feed(encoder.encode("\r\x1b[3J\x1b[H\x1b[2J\x1b7\x1b[r\x1b8"));
    });
    expect(onReady).toHaveBeenCalledTimes(1);
    await act(async () => {
      feed(encoder.encode("more output"));
    });
    expect(onReady).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("reports ready from the fallback when the launch never clears", async () => {
  vi.useFakeTimers();
  const { host, root } = setup();
  const onReady = vi.fn();
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "fleet-pane-fallback",
          cwd: "/tmp",
          active: true,
          initialInput: "claude\r",
          onReady,
        }),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(pty.writePty).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INITIAL_INPUT_PAINT_FALLBACK_MS);
    });
    expect(onReady).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
  }
});

it("reports the PTY exit code to its owner", async () => {
  const { host, root } = setup();
  const onExit = vi.fn();
  let reportExit!: (code: number | null) => void;
  pty.subscribePty.mockImplementationOnce((_id, _onData, exit) => {
    reportExit = exit!;
    return () => {};
  });
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "fleet-pane-exit",
          cwd: "/tmp",
          active: true,
          onExit,
        }),
      );
    });
    await flushStart();
    await act(async () => {
      reportExit(3);
    });
    expect(onExit).toHaveBeenCalledWith(3);
    await act(async () => {
      reportExit(null);
    });
    expect(onExit).toHaveBeenLastCalledWith(null);
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("reports a failed spawn and skips the initial input", async () => {
  const { host, root } = setup();
  const onReady = vi.fn();
  const onSpawnError = vi.fn();
  pty.spawnPty.mockRejectedValueOnce(new Error("spawn refused"));
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "broken",
          cwd: "/tmp",
          active: true,
          initialInput: "claude\r",
          onReady,
          onSpawnError,
        }),
      );
    });
    await flushStart();
    expect(onSpawnError).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
    expect(pty.writePty).not.toHaveBeenCalled();
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

function findShortcut() {
  return IS_MAC
    ? { key: "f", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }
    : { key: "f", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false };
}

function pressFind() {
  const handler = xterm.keyHandlers.at(-1)!;
  const event = new KeyboardEvent("keydown", {
    ...findShortcut(),
    bubbles: true,
    cancelable: true,
  });
  let allowed!: boolean;
  act(() => {
    allowed = handler(event);
  });
  return { event, allowed };
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function keyDown(input: HTMLInputElement, init: KeyboardEventInit) {
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}

it("opens the find bar from the terminal shortcut without typing into the shell", async () => {
  const { host, root } = setup();
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, { id: "find", cwd: "/tmp", active: true }),
      );
    });
    await flushStart();
    expect(
      host.querySelector('input[aria-label="Find in terminal"]'),
    ).toBeNull();
    const { event, allowed } = pressFind();
    expect(allowed).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(
      host.querySelector('input[aria-label="Find in terminal"]'),
    ).not.toBeNull();
    expect(pty.writePty).not.toHaveBeenCalled();
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  }
});

it("searches as you type, steps matches and closes with Escape", async () => {
  vi.useFakeTimers();
  const { host, root } = setup();
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "find-steps",
          cwd: "/tmp",
          active: true,
        }),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    pressFind();
    const addon = search.addons.at(-1)!;
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Find in terminal"]',
    )!;

    typeInto(input, "mono");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TERMINAL_SEARCH_DEBOUNCE_MS);
    });
    expect(addon.findNext).toHaveBeenCalledTimes(1);
    expect(addon.findNext).toHaveBeenLastCalledWith(
      "mono",
      expect.objectContaining({ caseSensitive: false, regex: false }),
    );

    keyDown(input, { key: "Enter" });
    expect(addon.findNext).toHaveBeenCalledTimes(2);
    keyDown(input, { key: "Enter", shiftKey: true });
    expect(addon.findPrevious).toHaveBeenCalledTimes(1);

    act(() => {
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Match case"]')!
        .click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TERMINAL_SEARCH_DEBOUNCE_MS);
    });
    expect(addon.findNext).toHaveBeenLastCalledWith(
      "mono",
      expect.objectContaining({ caseSensitive: true }),
    );

    keyDown(input, { key: "Escape" });
    expect(
      host.querySelector('input[aria-label="Find in terminal"]'),
    ).toBeNull();
    expect(addon.clearDecorations).toHaveBeenCalled();
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
  }
});

it("reports when a query has no matches", async () => {
  vi.useFakeTimers();
  const { host, root } = setup();
  try {
    await act(async () => {
      root.render(
        createElement(TerminalView, {
          id: "find-missing",
          cwd: "/tmp",
          active: true,
        }),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const addon = search.addons.at(-1)!;
    addon.findNext.mockReturnValue(false);
    pressFind();
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Find in terminal"]',
    )!;
    typeInto(input, "zzz");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TERMINAL_SEARCH_DEBOUNCE_MS);
    });
    expect(host.textContent).toContain("No results");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
  }
});

it("repaints Signature ANSI colors in place and restores the original terminal", async () => {
  const { root, host } = setup();
  try {
    await act(async () => {
      root.render(createElement(TerminalView, { id: "signature", cwd: "/tmp", active: true }));
    });
    const options = xterm.instances[0].options;
    const original = options.theme;
    document.documentElement.dataset.motion = "reduced";
    document.documentElement.dataset.design = "signature";
    window.dispatchEvent(new Event("vibegrid:signature-change"));
    expect(options.theme?.blue).toBe("#72bcff");
    expect(options.cursorBlink).toBe(false);
    delete document.documentElement.dataset.design;
    window.dispatchEvent(new Event("vibegrid:signature-change"));
    expect(options.theme).toEqual(original);
    expect(options.cursorBlink).toBe(true);
    expect(pty.spawnPty).toHaveBeenCalledTimes(1);
  } finally {
    delete document.documentElement.dataset.motion;
    delete document.documentElement.dataset.design;
    await act(async () => root.unmount());
    host.remove();
  }
});
