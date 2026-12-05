// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BASE_FONT_SIZE_DEFAULT,
  BASE_FONT_SIZE_MAX,
  BASE_FONT_SIZE_MIN,
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MODES,
  TERMINAL_FONT_SIZE_DEFAULT,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  UI_FONT_DEFAULT,
  SYSTEM_UI_FONT_STACK,
  appFontSizeCssVariables,
  appTypographyScale,
  applyBaseFontSize,
  applyChatWidth,
  applyUiFont,
  baseFontSizeCssVariables,
  chatWidthCssVariables,
  initTypography,
  loadBaseFontSize,
  loadChatWidth,
  loadTerminalFontFamily,
  loadTerminalFontSize,
  loadUiFont,
  normalizeBaseFontSize,
  normalizeChatWidth,
  normalizeTerminalFontFamily,
  normalizeTerminalFontSize,
  normalizeUiFont,
  saveBaseFontSize,
  saveChatWidth,
  saveTerminalFontFamily,
  saveTerminalFontSize,
  saveUiFont,
  subscribeBaseFontSize,
  subscribeTerminalTypography,
} from "./typography";

function stubLocalStorage() {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  });
}

beforeEach(() => {
  stubLocalStorage();
  for (const property of [
    "--chat-column-max-width",
    "--font-sans",
    "--base-font-size",
    "--base-line-height",
    "--markdown-font-size",
    "--markdown-line-height",
    "--app-font-size-ui",
    "--app-font-size-ui-lg",
    "--app-font-size-ui-sm",
    "--app-font-size-ui-xs",
    "--app-font-size-ui-2xs",
    "--app-font-size-ui-meta",
    "--app-font-size-ui-timestamp",
    "--app-font-size-chat",
    "--app-font-size-chat-code",
    "--app-font-size-chat-meta",
    "--app-font-size-chat-tiny",
  ]) {
    document.documentElement.style.removeProperty(property);
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("chat width", () => {
  it("defaults to the reference-standard column", () => {
    expect(CHAT_WIDTH_DEFAULT).toBe("standard");
    expect(chatWidthCssVariables(CHAT_WIDTH_DEFAULT)).toEqual({
      "--chat-column-max-width": "46rem",
    });
  });

  it("maps the three presets onto the column variable", () => {
    for (const mode of CHAT_WIDTH_MODES) {
      expect(normalizeChatWidth(mode)).toBe(mode);
    }
    expect(normalizeChatWidth("huge")).toBe(CHAT_WIDTH_DEFAULT);
    expect(chatWidthCssVariables("standard")).toEqual({
      "--chat-column-max-width": "46rem",
    });
    expect(chatWidthCssVariables("wide")).toEqual({
      "--chat-column-max-width": "56rem",
    });
    expect(chatWidthCssVariables("full")).toEqual({
      "--chat-column-max-width": "100%",
    });
  });

  it("applies and persists the preset", () => {
    saveChatWidth("full");
    expect(localStorage.getItem("vibegrid.chatWidth")).toBe("full");
    expect(loadChatWidth()).toBe("full");
    expect(
      document.documentElement.style.getPropertyValue("--chat-column-max-width"),
    ).toBe("100%");
  });
});

describe("base font size", () => {
  it("clamps to the supported range and rounds to whole pixels", () => {
    expect(normalizeBaseFontSize(13)).toBe(13);
    expect(normalizeBaseFontSize(13.4)).toBe(13);
    expect(normalizeBaseFontSize(2)).toBe(BASE_FONT_SIZE_MIN);
    expect(normalizeBaseFontSize(99)).toBe(BASE_FONT_SIZE_MAX);
    expect(normalizeBaseFontSize("16")).toBe(16);
    expect(normalizeBaseFontSize(Number.NaN)).toBe(BASE_FONT_SIZE_DEFAULT);
    expect(normalizeBaseFontSize("junk")).toBe(BASE_FONT_SIZE_DEFAULT);
  });

  it("derives transcript and prose sizes that match today's defaults", () => {
    expect(baseFontSizeCssVariables(13)).toEqual({
      "--base-font-size": "13px",
      "--base-line-height": "20px",
      "--markdown-font-size": "14px",
      "--markdown-line-height": "24px",
    });
    expect(baseFontSizeCssVariables(18)).toEqual({
      "--base-font-size": "18px",
      "--base-line-height": "28px",
      "--markdown-font-size": "19px",
      "--markdown-line-height": "32px",
    });
  });

  it("applies, persists, and tells subscribers", () => {
    const listener = vi.fn();
    const off = subscribeBaseFontSize(listener);
    saveBaseFontSize(15.6);
    expect(localStorage.getItem("vibegrid.baseFontSize")).toBe("16");
    expect(loadBaseFontSize()).toBe(16);
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--base-font-size")).toBe("16px");
    expect(root.style.getPropertyValue("--base-line-height")).toBe("25px");
    expect(root.style.getPropertyValue("--markdown-font-size")).toBe("17px");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    saveBaseFontSize(14);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("interface font", () => {
  it("defaults to the system stack and sets Geist explicitly", () => {
    expect(UI_FONT_DEFAULT).toBe("system");
    expect(normalizeUiFont("system")).toBe("system");
    expect(normalizeUiFont("comic")).toBe(UI_FONT_DEFAULT);
    expect(SYSTEM_UI_FONT_STACK).toContain("-apple-system");
    expect(SYSTEM_UI_FONT_STACK).toContain("system-ui");

    applyUiFont("geist");
    expect(
      document.documentElement.style.getPropertyValue("--font-sans"),
    ).toContain("Geist");

    applyUiFont("system");
    expect(document.documentElement.style.getPropertyValue("--font-sans")).toBe(
      "",
    );
  });

  it("persists the choice", () => {
    saveUiFont("system");
    expect(localStorage.getItem("vibegrid.uiFont")).toBe("system");
    expect(loadUiFont()).toBe("system");
  });
});

describe("terminal typography", () => {
  it("defaults to VibeGrid's 12px", () => {
    expect(TERMINAL_FONT_SIZE_DEFAULT).toBe(12);
    expect(loadTerminalFontSize()).toBe(12);
    expect(normalizeTerminalFontSize(undefined)).toBe(12);
  });

  it("clamps the font size to the supported range and rounds to whole pixels", () => {
    expect(normalizeTerminalFontSize(13)).toBe(13);
    expect(normalizeTerminalFontSize(13.4)).toBe(13);
    expect(normalizeTerminalFontSize(2)).toBe(TERMINAL_FONT_SIZE_MIN);
    expect(normalizeTerminalFontSize(99)).toBe(TERMINAL_FONT_SIZE_MAX);
    expect(normalizeTerminalFontSize("16")).toBe(16);
    expect(normalizeTerminalFontSize(Number.NaN)).toBe(
      TERMINAL_FONT_SIZE_DEFAULT,
    );
    expect(normalizeTerminalFontSize("junk")).toBe(TERMINAL_FONT_SIZE_DEFAULT);
  });

  it("persists the size and tells open terminals", () => {
    const listener = vi.fn();
    const off = subscribeTerminalTypography(listener);
    saveTerminalFontSize(16.2);
    expect(localStorage.getItem("vibegrid.terminalFontSize")).toBe("16");
    expect(loadTerminalFontSize()).toBe(16);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    saveTerminalFontSize(15);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("trims the family, caps its length, and falls back to the stylesheet stack", () => {
    expect(normalizeTerminalFontFamily("  'Iosevka', monospace  ")).toBe(
      "'Iosevka', monospace",
    );
    expect(normalizeTerminalFontFamily(null)).toBe("");
    expect(normalizeTerminalFontFamily("x".repeat(400))).toHaveLength(200);

    saveTerminalFontFamily("'Iosevka', monospace");
    expect(loadTerminalFontFamily()).toBe("'Iosevka', monospace");
    expect(localStorage.getItem("vibegrid.terminalFontFamily")).toBe(
      "'Iosevka', monospace",
    );

    saveTerminalFontFamily("   ");
    expect(loadTerminalFontFamily()).toBe("");
    expect(localStorage.getItem("vibegrid.terminalFontFamily")).toBe("");
  });

  it("tells open terminals when the family changes", () => {
    const listener = vi.fn();
    const off = subscribeTerminalTypography(listener);
    saveTerminalFontFamily("Menlo");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("initTypography", () => {
  it("applies every stored knob on boot", () => {
    localStorage.setItem("vibegrid.chatWidth", "standard");
    localStorage.setItem("vibegrid.uiFont", "geist");
    localStorage.setItem("vibegrid.baseFontSize", "16");
    initTypography();
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--chat-column-max-width")).toBe("46rem");
    expect(
      root.style.getPropertyValue("--font-sans"),
    ).toContain("Geist");
    expect(root.style.getPropertyValue("--base-font-size")).toBe("16px");
    expect(root.style.getPropertyValue("--app-font-size-ui")).toBe("16px");
  });
});

describe("app type scale", () => {
  it("derives VibeGrid's scale from the chat size at the 13px default", () => {
    expect(appTypographyScale(13)).toEqual({
      uiPx: 13,
      uiLgPx: 14,
      uiSmPx: 12,
      uiXsPx: 11,
      ui2XsPx: 10,
      uiMetaPx: 11,
      uiTimestampPx: 9,
      chatPx: 13,
      chatCodePx: 12,
      chatMetaPx: 9,
      chatTinyPx: 9,
    });
  });

  it("holds VibeGrid's clamps at both ends of the range", () => {
    expect(appTypographyScale(11)).toMatchObject({
      uiLgPx: 12,
      uiXsPx: 10,
      uiTimestampPx: 8,
      chatCodePx: 10,
      chatTinyPx: 8,
    });
    expect(appTypographyScale(18)).toMatchObject({
      uiLgPx: 19,
      uiSmPx: 17,
      uiXsPx: 15,
      ui2XsPx: 14,
      chatCodePx: 17,
      chatTinyPx: 12,
    });
  });

  it("emits the px variables the stylesheet's utilities read", () => {
    expect(appFontSizeCssVariables(13)).toEqual({
      "--app-font-size-ui": "13px",
      "--app-font-size-ui-lg": "14px",
      "--app-font-size-ui-sm": "12px",
      "--app-font-size-ui-xs": "11px",
      "--app-font-size-ui-2xs": "10px",
      "--app-font-size-ui-meta": "11px",
      "--app-font-size-ui-timestamp": "9px",
      "--app-font-size-chat": "13px",
      "--app-font-size-chat-code": "12px",
      "--app-font-size-chat-meta": "9px",
      "--app-font-size-chat-tiny": "9px",
    });
  });

  it("rewrites the scale whenever the chat size is applied", () => {
    applyBaseFontSize(17);
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--app-font-size-ui")).toBe("17px");
    expect(root.style.getPropertyValue("--app-font-size-ui-sm")).toBe("16px");
    expect(root.style.getPropertyValue("--base-font-size")).toBe("17px");
  });
});
