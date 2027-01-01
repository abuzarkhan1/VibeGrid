import { SIGNATURE_CHANGE, SIGNATURE_ID } from "../../themes/signature/definition";
import { signatureAnsi } from "../../themes/signature/terminal";
import { getActive, subscribeThemes } from "../../themes/library";
import { ansiColors } from "../../themes/theme";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState } from "react";
import {
  getPtyStatus,
  killPty,
  resizePty,
  spawnPty,
  detachPty,
  subscribePty,
  writePty,
} from "../../../platform/tauri/pty";
import { isOscColorQuery, oscColorReply } from "../model/terminalChrome";
import {
  isMacTerminalClearShortcut,
  macTerminalShortcutData,
} from "../model/terminalKeys";
import {
  defaultTerminalTitle,
  scanOscCwd,
  type TerminalMetaPatch,
} from "../model/terminalTab";
import {
  isLightScheme,
  SCHEME_CHANGE_EVENT,
} from "../../settings/model/appearance";
import {
  loadTerminalFontFamily,
  loadTerminalFontSize,
  subscribeTerminalTypography,
} from "../../settings/model/typography";
import {
  applyTerminalChrome,
  fitTerminal,
  resetGridStretch,
  type TerminalFitMode,
} from "../model/terminalLayout";
import { IS_MAC } from "../../../platform/tauri/platform";
import {
  layoutTransitionActive,
  onLayoutTransitionEnd,
} from "../../../shared/lib/layoutTransition";
import {
  findInTerminal,
  TERMINAL_SEARCH_DEBOUNCE_MS,
} from "../model/terminalSearch";
import { TerminalFindBar } from "./TerminalFindBar";
import "@xterm/xterm/css/xterm.css";

type Props = {
  id: string;
  cwd: string;
  active: boolean;
  onMetaChange?: (patch: TerminalMetaPatch) => void;
  initialInput?: string;
  savedSessionId?: string;
  onReady?: () => void;
  onSpawnError?: () => void;
  onExit?: (code: number | null) => void;
};

function cssColor(expr: string, fallback: string): string {
  const probe = document.createElement("span");
  probe.style.color = expr;
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color || fallback;
}

function cssHexColor(expr: string, fallback: string): string {
  const color = cssColor(expr, fallback);
  if (/^#[\da-f]{6}$/i.test(color)) return color;
  const channels = color
    .match(/[\d.]+/g)
    ?.slice(0, 3)
    .map(Number);
  if (!channels || channels.length < 3 || channels.some(Number.isNaN)) {
    return fallback;
  }
  return `#${channels
    .map((channel) =>
      Math.round(Math.min(255, Math.max(0, channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const ANSI_DARK = {
  black: "#1d2428",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#fbbf24",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#e8eef2",
  brightBlack: "#64748b",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde68a",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#f8fafc",
};

const ANSI_LIGHT = {
  black: "#383a42",
  red: "#e45649",
  green: "#50a14f",
  yellow: "#c18401",
  blue: "#4078f2",
  magenta: "#a626a4",
  cyan: "#0184bc",
  white: "#fafafa",
  brightBlack: "#7c8591",
  brightRed: "#df6b60",
  brightGreen: "#68b567",
  brightYellow: "#d19a2f",
  brightBlue: "#5c89f5",
  brightMagenta: "#b54bb3",
  brightCyan: "#1f9cc9",
  brightWhite: "#ffffff",
};

function terminalTheme(light: boolean) {
  const custom = getActive();
  return {
    background: "#00000000",
    foreground: cssColor("var(--color-content)", light ? "#2e2e2e" : "#e8eef2"),
    cursor: cssColor("var(--color-accent)", light ? "#4078f2" : "#4da3f5"),
    cursorAccent: light ? "#ffffff" : "#000000",
    selectionBackground: light ? "rgba(0,0,0,0.18)" : "rgba(255,255,255,0.18)",
    selectionInactiveBackground: light
      ? "rgba(0,0,0,0.08)"
      : "rgba(255,255,255,0.08)",
    ...(document.documentElement.dataset.design === SIGNATURE_ID
      ? signatureAnsi[light ? "light" : "dark"]
      : custom
        ? ansiColors(custom, light ? "light" : "dark")
        : light ? ANSI_LIGHT : ANSI_DARK),
  };
}

function terminalFontFamily(): string {
  const custom = loadTerminalFontFamily();
  if (custom) return custom;
  const fromCss = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-terminal")
    .trim();
  return fromCss || "ui-monospace, SFMono-Regular, Menlo, Monaco, monospace";
}

const INACTIVE_STATUS_POLL_MS = 5_000;
const stoppingPtys = new Map<string, Promise<void>>();

export const INITIAL_INPUT_PAINT_FALLBACK_MS = 4000;

function oscColors() {
  const light = isLightScheme();
  return {
    fg: cssHexColor("var(--color-content)", light ? "#0d0d0d" : "#fcfcfc"),
    bg: cssHexColor(
      "var(--color-background-base)",
      light ? "#fcfcfc" : "#0f0f0f",
    ),
    cursor: cssHexColor("var(--color-accent)", light ? "#c74614" : "#f2612d"),
  };
}

function openTerminalLink(uri: string) {
  if (!/^https?:\/\//i.test(uri)) return;
  void openUrl(uri).catch(() => undefined);
}

export function TerminalView({
  id,
  cwd,
  active,
  onMetaChange,
  initialInput,
  savedSessionId,
  onReady,
  onSpawnError,
  onExit,
}: Props) {
  const outerRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findMissing, setFindMissing] = useState(false);
  const spawned = useRef(false);
  const applySizeRef = useRef<() => void>(() => {});
  const onMetaChangeRef = useRef(onMetaChange);
  onMetaChangeRef.current = onMetaChange;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onSpawnErrorRef = useRef(onSpawnError);
  onSpawnErrorRef.current = onSpawnError;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const runningProcessRef = useRef<string | null>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const host = hostRef.current;
    if (!outer || !host) return;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily: terminalFontFamily(),
      fontSize: loadTerminalFontSize(),
      lineHeight: 1,
      letterSpacing: 0,
      scrollback: 2000,
      allowTransparency: true,
      smoothScrollDuration: 0,
      theme: terminalTheme(isLightScheme()),
      macOptionIsMeta: IS_MAC,
      linkHandler: { activate: (_event, uri) => openTerminalLink(uri) },
    });
    term.loadAddon(new WebLinksAddon((_event, uri) => openTerminalLink(uri)));
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    searchAddonRef.current = searchAddon;
    term.open(host);
    termRef.current = term;
    let closed = false;

    const onCopy = (event: ClipboardEvent) => {
      const text = term.getSelection();
      if (!text) return;
      event.clipboardData?.setData("text/plain", text);
      event.preventDefault();
    };
    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData("text/plain");
      if (!text) return;
      event.preventDefault();
      term.paste(text);
    };
    host.addEventListener("copy", onCopy);
    host.addEventListener("paste", onPaste);

    term.attachCustomKeyEventHandler((event) => {
      const findShortcut = IS_MAC
        ? event.metaKey && !event.ctrlKey && !event.altKey
        : event.ctrlKey && event.shiftKey && !event.altKey;
      if (findShortcut && event.key.toLowerCase() === "f") {
        if (event.type === "keydown") {
          event.preventDefault();
          event.stopPropagation();
          setFindOpen(true);
          findInputRef.current?.focus();
          findInputRef.current?.select();
        }
        return false;
      }

      const shortcutData = IS_MAC ? macTerminalShortcutData(event) : null;
      if (shortcutData) {
        if (event.type === "keydown") {
          event.preventDefault();
          event.stopPropagation();
          term.input(shortcutData);
        }
        return false;
      }
      if (IS_MAC && isMacTerminalClearShortcut(event)) {
        if (event.isComposing) return false;
        if (event.type === "keydown") {
          event.preventDefault();
          term.clear();
        }
        return false;
      }

      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey) return true;
      const key = event.key.toLowerCase();
      if (key === "c") {
        if (term.hasSelection()) return false;
        if (event.metaKey && !event.ctrlKey) return false;
        return true;
      }
      if (key === "v") return false;
      return true;
    });

    let oscBuffer = "";

    let readyFired = false;
    let awaitingPaint = false;
    let paintFallback: number | null = null;
    let paintTail = "";

    const cancelPaintWatch = () => {
      awaitingPaint = false;
      if (paintFallback != null) {
        window.clearTimeout(paintFallback);
        paintFallback = null;
      }
    };
    const fireReady = () => {
      if (closed || readyFired) return;
      readyFired = true;
      cancelPaintWatch();
      onReadyRef.current?.();
    };

    let unsubscribe = () => {};
    let didStart = false;
    const start = () => {
      if (closed) return;
      unsubscribe = subscribePty(
        id,
        (data) => {
          if (closed) return;
          let text: string | null = null;
          const decode = () => (text ??= new TextDecoder().decode(data));
          if (awaitingPaint) {
            const scanned = paintTail + decode();
            if (scanned.includes("\x1b[2J")) {
              fireReady();
            } else {
              paintTail = scanned.slice(-4);
            }
          }
          const onMeta = onMetaChangeRef.current;
          if (onMeta) {
            const scanned = scanOscCwd(decode(), oscBuffer);
            oscBuffer = scanned.rest;
            if (scanned.cwd) {
              const patch: TerminalMetaPatch = { cwd: scanned.cwd };
              if (!runningProcessRef.current) {
                patch.title = defaultTerminalTitle(scanned.cwd);
              }
              onMeta(patch);
            }
          }
          term.write(data);
        },
        (code) => {
          if (closed) return;
          readyFired = true;
          cancelPaintWatch();
          const status = code == null ? "" : ` (${code})`;
          term.writeln(`\r\n[process exited${status}]`);
          onExitRef.current?.(code);
        },
      );
      didStart = true;
      if (savedSessionId) {
        awaitingPaint = !!initialInput;
        return spawnPty(id, cwd, term.cols, term.rows, {
          id: savedSessionId,
          initialInput,
        });
      }
      return spawnPty(id, cwd, term.cols, term.rows);
    };

    const starting = (stoppingPtys.get(id) ?? Promise.resolve())
      .then(start)
      .then(() => {
        if (!closed) spawned.current = true;
      })
      .catch((error) => {
        spawned.current = false;
        if (!closed) {
          const message =
            error instanceof Error ? error.message : String(error);
          term.writeln(`\x1b[31m${message}\x1b[0m`);
        }
        throw error;
      });
    void starting.catch(() => undefined);

    // EXTERNAL(POSIX PTY): The OS kernel TTY input buffer queues writes until the shell reads
    // them, avoiding prompt sniffing or arbitrary delays when sending initial commands.
    void starting
      .then(() =>
        closed || !initialInput || savedSessionId
          ? undefined
          : writePty(id, initialInput),
      )
      .then(() => {
        if (closed || readyFired) return;
        if (!initialInput) {
          fireReady();
          return;
        }
        awaitingPaint = true;
        paintFallback = window.setTimeout(
          fireReady,
          INITIAL_INPUT_PAINT_FALLBACK_MS,
        );
      })
      .catch(() => {
        if (!closed) onSpawnErrorRef.current?.();
      });

    const dataSub = term.onData((data) => {
      void starting
        .then(() => (closed ? undefined : writePty(id, data)))
        .catch(() => undefined);
    });

    const replyOsc = (code: 10 | 11 | 12, hex: string) => {
      const reply = oscColorReply(code, hex);
      if (reply) {
        void starting
          .then(() => (closed ? undefined : writePty(id, reply)))
          .catch(() => undefined);
      }
      return true;
    };
    const oscFg = term.parser.registerOscHandler(10, (data) =>
      isOscColorQuery(data) ? replyOsc(10, oscColors().fg) : false,
    );
    const oscBg = term.parser.registerOscHandler(11, (data) =>
      isOscColorQuery(data) ? replyOsc(11, oscColors().bg) : false,
    );
    const oscCursor = term.parser.registerOscHandler(12, (data) =>
      isOscColorQuery(data) ? replyOsc(12, oscColors().cursor) : false,
    );

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const root = document.documentElement;
    let suppressed = false;
    const updateBlink = () => {
      const quiet = root.dataset.design === SIGNATURE_ID &&
        (reduced.matches || root.dataset.motion === "reduced");
      if (quiet && term.options.cursorBlink) {
        suppressed = true;
        term.options.cursorBlink = false;
      } else if (!quiet && suppressed) {
        suppressed = false;
        term.options.cursorBlink = true;
      }
    };
    const motionObserver = new MutationObserver(updateBlink);
    motionObserver.observe(root, { attributeFilter: ["data-motion"] });
    reduced.addEventListener("change", updateBlink);
    updateBlink();
    const onSchemeChange = () => {
      updateBlink();
      term.options.theme = terminalTheme(isLightScheme());
    };
    window.addEventListener(SCHEME_CHANGE_EVENT, onSchemeChange);
    let paintedTheme = getActive();
    const unsubscribeThemes = subscribeThemes(() => {
      if (getActive() === paintedTheme) return;
      paintedTheme = getActive();
      onSchemeChange();
    });
    window.addEventListener(SIGNATURE_CHANGE, onSchemeChange);

    term.attachCustomWheelEventHandler(() => {
      if (term.element?.classList.contains("enable-mouse-events")) return true;
      return term.buffer.active.type !== "alternate";
    });

    let lastCols = 0;
    let lastRows = 0;
    let raf = 0;
    let tuiMode = false;

    const fitMode = (): TerminalFitMode =>
      term.buffer.active.type === "alternate" ? "tui" : "shell";

    const syncAltScreenMode = () => {
      const next = fitMode() === "tui";
      if (next === tuiMode) return;
      tuiMode = next;
      applyTerminalChrome(term, outer, next);
      if (!next) resetGridStretch(term);
      lastCols = 0;
      lastRows = 0;
      schedule();
    };

    const applySize = () => {
      if (closed || layoutTransitionActive()) return;
      const next = fitTerminal(term, host, fitMode());
      if (!next) return;
      const { cols, rows } = next;
      if (cols === lastCols && rows === lastRows) return;
      lastCols = cols;
      lastRows = rows;
      void starting
        .then(() => (closed ? undefined : resizePty(id, cols, rows)))
        .catch(() => {
          lastCols = 0;
          lastRows = 0;
        });
    };

    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        applySize();
      });
    };

    // EXTERNAL(xterm.js): xterm.js measures glyph cells in JavaScript rather than observing CSS
    // variables, so typography changes require updating terminal options and refitting
    // explicitly.
    const unsubscribeTypography = subscribeTerminalTypography(() => {
      term.options.fontSize = loadTerminalFontSize();
      term.options.fontFamily = terminalFontFamily();
      lastCols = 0;
      lastRows = 0;
      schedule();
    });

    applySizeRef.current = applySize;
    const renderSub = term.onRender(() => {
      if (!spawned.current) applySize();
    });
    const bufferSub = term.buffer.onBufferChange(syncAltScreenMode);
    syncAltScreenMode();
    const frame = requestAnimationFrame(applySize);
    const unsubscribeLayoutTransition = onLayoutTransitionEnd(schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(host);

    return () => {
      closed = true;
      cancelPaintWatch();
      cancelAnimationFrame(frame);
      if (raf) cancelAnimationFrame(raf);
      observer.disconnect();
      unsubscribeLayoutTransition();
      unsubscribeTypography();
      outer.classList.remove("vibegrid-terminal--alt-screen");
      applySizeRef.current = () => {};
      host.removeEventListener("copy", onCopy);
      host.removeEventListener("paste", onPaste);
      window.removeEventListener(SCHEME_CHANGE_EVENT, onSchemeChange);
      unsubscribeThemes();
      motionObserver.disconnect();
      reduced.removeEventListener("change", updateBlink);
      window.removeEventListener(SIGNATURE_CHANGE, onSchemeChange);
      dataSub.dispose();
      oscFg.dispose();
      oscBg.dispose();
      oscCursor.dispose();
      renderSub.dispose();
      bufferSub.dispose();
      const stopping = starting
        .catch(() => undefined)
        .then(() => {
          unsubscribe();
          if (!didStart) return;
          return savedSessionId ? detachPty(id) : killPty(id);
        })
        .finally(() => {
          if (stoppingPtys.get(id) === stopping) stoppingPtys.delete(id);
        });
      stoppingPtys.set(id, stopping);
      term.dispose();
      termRef.current = null;
      searchAddonRef.current = null;
      spawned.current = false;
    };
  }, [id]);

  useEffect(() => {
    if (!findOpen) return;
    const addon = searchAddonRef.current;
    if (!addon) return;
    if (!findQuery) {
      setFindMissing(false);
      addon.clearDecorations();
      return;
    }
    const timer = window.setTimeout(() => {
      setFindMissing(
        findInTerminal(addon, findQuery, "next", findCaseSensitive) ===
          "missing",
      );
    }, TERMINAL_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [findOpen, findQuery, findCaseSensitive]);

  const closeFind = () => {
    setFindOpen(false);
    setFindQuery("");
    setFindMissing(false);
    searchAddonRef.current?.clearDecorations();
    termRef.current?.focus();
  };

  const stepFind = (direction: "next" | "previous") => {
    const addon = searchAddonRef.current;
    if (!addon) return;
    setFindMissing(
      findInTerminal(addon, findQuery, direction, findCaseSensitive) ===
        "missing",
    );
  };

  const wantsMeta = !!onMetaChange;
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (!wantsMeta) return;
    let lastForeground: string | null = null;
    let inFlight = false;
    const refresh = () => {
      if (!spawned.current) return;
      if (document.hidden) return;
      if (inFlight) return;
      inFlight = true;
      void getPtyStatus(id)
        .then(({ foreground }) => {
          const fg = foreground?.trim() || null;
          runningProcessRef.current = fg;
          if (fg === lastForeground) return;
          lastForeground = fg;
          onMetaChangeRef.current?.(
            fg
              ? { title: fg, foreground: fg }
              : { title: defaultTerminalTitle(cwd), foreground: null },
          );
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    };
    refresh();
    let lastPoll = performance.now();
    const interval = setInterval(() => {
      const now = performance.now();
      if (!activeRef.current && now - lastPoll < INACTIVE_STATUS_POLL_MS) return;
      lastPoll = now;
      refresh();
    }, 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id, cwd, wantsMeta]);

  useEffect(() => {
    if (!active) return;
    applySizeRef.current();
    termRef.current?.focus();
  }, [active]);

  return (
    <div
      ref={outerRef}
      className="vibegrid-terminal relative flex h-full w-full min-h-0 min-w-0 flex-col"
      onMouseDown={() => termRef.current?.focus()}
    >
      {findOpen && (
        <TerminalFindBar
          inputRef={findInputRef}
          query={findQuery}
          caseSensitive={findCaseSensitive}
          noResults={findMissing}
          onQueryChange={setFindQuery}
          onToggleCase={() => setFindCaseSensitive((value) => !value)}
          onNext={() => stepFind("next")}
          onPrevious={() => stepFind("previous")}
          onClose={closeFind}
        />
      )}
      <div
        ref={hostRef}
        className="vibegrid-terminal-host min-h-0 min-w-0 flex-1 overflow-hidden"
      />
    </div>
  );
}
