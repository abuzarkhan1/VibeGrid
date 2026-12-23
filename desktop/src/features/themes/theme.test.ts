import { describe, expect, it } from "vitest";
import { themePrompt } from "./command";
import {
  buildTheme,
  contrast,
  parseTheme,
  shikiThemes,
  starter,
  variables,
} from "./theme";
import { fromAI, imageDimensions, offline } from "./generate";
import { createBoundedCodePlugin } from "../files/editor/codeHighlightEngine";
import type { HighlightResult } from "@streamdown/code";

describe("custom themes", () => {
  it("only consumes a leading slash command", () => {
    expect(themePrompt("/theme")).toBe("");
    expect(themePrompt("/theme teal rain")).toBe("teal rain");
    for (const value of [
      "/themes",
      "why /theme",
      "> /theme",
      "\u0060/theme\u0060",
      "/theme:foo",
    ])
      expect(themePrompt(value)).toBeNull();
  });
  it("honors mood board order and pinned accents", () => {
    const refs = [
      { src: "private", colors: ["#abcd00", "#dd3322"] },
      { src: "private2", colors: ["#668877"] },
    ];
    const d = offline("", refs, "#121212");
    expect(d.base).toBe("#abcd00");
    expect(d.accent).toBe("#121212");
    expect(JSON.stringify(buildTheme(d))).not.toContain("private");
  });
  it("accepts structured provider output only", () => {
    const payload = {
      ...starter,
      ...starter.wallpapers,
      script: "ignore",
      home: { ...starter.wallpapers.home, density: 500 },
    };
    const d = fromAI(
      `Here is your theme:\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\nEnjoy!`,
      "#416adb",
    );
    expect(d.wallpapers.home.density).toBe(100);
    expect(d.accent).toBe("#416adb");
    expect(d).not.toHaveProperty("script");
    expect(() => fromAI("oops", "")).toThrow();
    expect(() =>
      fromAI(JSON.stringify({ ...payload, home: { effect: "html" } }), ""),
    ).toThrow();
  });
  it("reads JPEG SOF dimensions past EXIF metadata before image decode", () => {
    const app1PayloadLen = 120;
    const buf = new Uint8Array(2 + 2 + app1PayloadLen + 11);
    buf[0] = 0xff;
    buf[1] = 0xd8;
    buf[2] = 0xff;
    buf[3] = 0xe1;
    buf[4] = (app1PayloadLen >> 8) & 0xff;
    buf[5] = app1PayloadLen & 0xff;
    const sof = 2 + 2 + app1PayloadLen;
    buf[sof] = 0xff;
    buf[sof + 1] = 0xc0;
    buf[sof + 2] = 0x00;
    buf[sof + 3] = 0x0b;
    buf[sof + 4] = 8;
    buf[sof + 5] = (5000 >> 8) & 0xff;
    buf[sof + 6] = 5000 & 0xff;
    buf[sof + 7] = (6000 >> 8) & 0xff;
    buf[sof + 8] = 6000 & 0xff;
    expect(imageDimensions(buf)).toEqual({ width: 6000, height: 5000 });
  });
  it("round-trips a data-only bundle and rejects foreign fields or invalid values", () => {
    const t = buildTheme(starter);
    expect(parseTheme(JSON.stringify(t))).toEqual(t);
    for (const patch of [
      { id: "../bad" },
      { schemaVersion: 2 },
      { accent: "url(http://invalid)" },
      { prompt: "unsafe" },
      { variants: {} },
      { wallpapers: { home: { effect: "script" } } },
    ]) {
      expect(() => parseTheme(JSON.stringify({ ...t, ...patch }))).toThrow();
    }
    expect(() =>
      parseTheme(JSON.stringify({ ...t, accent: "not-hex" })),
    ).toThrow("Invalid theme. Choose a VibeGrid theme JSON file.");
    expect(() => parseTheme("x".repeat(65537))).toThrow();
  });
  it("maintains contrast in both modes across extreme colors and selected text", () => {
    for (const accent of [
      "#000000",
      "#ffffff",
      "#888888",
      "#ccdd22",
      "#f10000",
      "#122176",
    ]) {
      for (const p of Object.values(
        buildTheme({ ...starter, accent, base: accent, secondary: accent })
          .variants,
      )) {
        for (const bg of [p.bg, p.surface, p.raised, p.selection]) {
          for (const fg of [
            p.text,
            p.muted,
            p.accent,
            p.foreground,
            p.danger,
            p.success,
            p.warning,
            ...Object.values(p.syntax),
          ])
            expect(contrast(bg, fg)).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
        expect(variables(p)["--color-content"]).toBe(p.text);
      }
    }
  });
  it("loads both palettes in the real Shiki engine and invalidates edited results", async () => {
    const plugin = createBoundedCodePlugin();
    const t = buildTheme(starter);
    const edited = buildTheme(
      { ...starter, accent: "#ee4477" },
      t.id,
      2,
      t.seed,
    );
    for (const [index, item] of [t, edited, buildTheme(starter), t].entries()) {
      const result = await new Promise<HighlightResult>((resolve) =>
        plugin.highlight(
          {
            language: "typescript",
            code: `const x = ${index}`,
            themes: shikiThemes(item),
          },
          resolve,
        ),
      );
      const style = JSON.stringify(result.tokens[0][0]).toLowerCase();
      expect(style).toContain(item.variants.light.syntax.keyword);
      expect(style).toContain(item.variants.dark.syntax.keyword);
    }
  });
});
