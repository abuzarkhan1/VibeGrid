import { describe, expect, it } from "vitest";
import { themePrompt } from "./command";
import {
  ansiColors,
  buildTheme,
  contrast,
  parseTheme,
  shikiThemes,
  starter,
  variables,
  type Colors,
} from "./theme";
import { fromAI, imageDimensions, offline, themeRequest } from "./generate";
import { createBoundedCodePlugin } from "../files/editor/codeHighlightEngine";
import type { HighlightResult } from "@streamdown/code";

const same = (color: string): Colors => ({
  background: color,
  text: color,
  accent: color,
  secondary: color,
  syntax: { keyword: color, comment: color },
});
const local = (prompt: string) => offline(prompt, [], "");

describe("custom themes", () => {
  it("keeps the background, text and syntax a theme asks for", () => {
    const { dark, light } = buildTheme(local("Dracula")!).variants;
    expect(dark.bg).toBe("#282a36");
    expect(dark.text).toBe("#f8f8f2");
    expect(dark.syntax.string).toBe("#f1fa8c");
    expect(dark.surface).not.toBe(dark.bg);
    expect(contrast(light.bg, "#000000")).toBeGreaterThan(15);
    expect(variables(dark)["--composer-glass-surface"]).toBe(dark.surface);
  });
  it("reads color roles and appearance from plain words", () => {
    const paper = local("cream paper with brown ink")!;
    expect(paper.appearance).toBe("light");
    expect(paper.colors.light.background).toBe("#faf3e0");
    expect(paper.colors.light.text).toBe("#8a5a3c");
    expect(paper.colors.light.accent).toBe("#8a5a3c");
    const neon = local("pure black with neon green")!;
    expect(neon.appearance).toBe("dark");
    expect(neon.colors.dark.background).toBe("#000000");
    expect(neon.colors.dark.accent).toBe("#39ff14");
    const roles = local("navy background, orange accent, #ffeecc text")!;
    expect(roles.colors.dark).toMatchObject({
      background: "#14213f",
      accent: "#f07a24",
      text: "#ffeecc",
    });
    expect(local("background: #2b1d0e accent #f90")!.colors.dark).toMatchObject({
      background: "#2b1d0e",
      accent: "#ff9900",
    });
    expect(local("dark blue theme")!.appearance).toBe("dark");
    expect(local("gruvbox light")!.appearance).toBe("light");
    expect(local("kala background, laal buttons")!.colors.dark).toMatchObject({
      background: "#000000",
      accent: "#e5484d",
    });
  });
  it("says so instead of inventing a theme it did not understand", () => {
    expect(local("asdfgh")).toBeNull();
    expect(local("make it darker")).toBeNull();
  });
  it("adjusts the current theme and keeps what was not mentioned", () => {
    const current = local("Dracula")!;
    const darker = offline("make it darker, no rain", [], "", current)!;
    expect(darker.name).toBe("Dracula");
    expect(darker.colors.dark.accent).toBe("#bd93f9");
    expect(contrast(darker.colors.dark.background, "#ffffff")).toBeGreaterThan(
      contrast(current.colors.dark.background, "#ffffff"),
    );
    expect(themeRequest("warmer", [], "", current)).toContain("#282a36");
    expect(themeRequest("warmer", [], "")).not.toContain('"currentTheme"');
  });
  it("reads role order, negation and ink on paper", () => {
    const dark = (prompt: string) => local(prompt)!.colors.dark;
    expect(dark("background navy accent orange")).toMatchObject({
      background: "#14213f",
      accent: "#f07a24",
    });
    expect(dark("background black text white")).toMatchObject({
      background: "#000000",
      text: "#ffffff",
    });
    expect(dark("dark background orange accent").accent).toBe("#f07a24");
    expect(dark("black background orange accent white text")).toMatchObject({
      background: "#000000",
      accent: "#f07a24",
      text: "#ffffff",
    });
    expect(local("black on white")!.colors.light).toMatchObject({
      background: "#ffffff",
      text: "#000000",
    });
    expect(local("not blue, green")!.name).toBe("Green");
    expect(local("no blue")).toBeNull();
    expect(dark("#282a36ff background").background).toBe("#282a36");
  });
  it("applies what is asked on top of a known palette", () => {
    const dracula = local("Dracula with orange accent")!;
    expect(dracula.colors.dark).toMatchObject({
      background: "#282a36",
      accent: "#f07a24",
    });
    expect(local("Dracula but darker")!.colors.dark.background).not.toBe("#282a36");
    expect(local("one dark blue theme")!.name).toBe("Blue");
    expect(local("one dark pro")!.name).toBe("One Dark");
    expect(local("catppuccin latte")!.appearance).toBe("light");
  });
  it("changes only the named color of the current theme", () => {
    const current = local("Dracula")!;
    const ask = (prompt: string) => offline(prompt, [], "", current)!;
    for (const prompt of ["change the accent to orange", "orange accent"]) {
      expect(ask(prompt).name).toBe("Dracula");
      expect(ask(prompt).colors.dark).toEqual({
        ...current.colors.dark,
        accent: "#f07a24",
      });
    }
    expect(ask("make buttons red and darker").colors.dark.accent).toBe("#e5484d");
    expect(ask("navy background, orange accent").name).toBe("Navy & Orange");
    let light = current;
    for (let i = 0; i < 12; i++) light = offline("darker", [], "", light)!;
    expect(light.colors.light.background).toBe(
      buildTheme(light).variants.light.bg,
    );
  });
  it("puts swapped provider variants the right way round", () => {
    const swapped = fromAI(
      JSON.stringify({
        dark: { background: "#ffffff", accent: "#aa3300" },
        light: { background: "#101010", accent: "#ff8800" },
      }),
      "",
    );
    expect(swapped.colors.dark.background).toBe("#101010");
    expect(swapped.colors.light.background).toBe("#ffffff");
  });
  it("still opens a saved theme after the derived shades are retuned", () => {
    const built = buildTheme(starter);
    const stored = structuredClone(built);
    stored.variants.dark.muted = "#123456";
    expect(parseTheme(JSON.stringify(stored))).toEqual(built);
  });
  it("opens themes saved before background and text could be chosen", () => {
    const built = buildTheme(starter);
    const { colors: _colors, appearance: _appearance, ...rest } = built;
    const old = {
      ...rest,
      accent: "#23b6ae",
      secondary: "#a684ee",
      base: "#284566",
    };
    const opened = parseTheme(JSON.stringify(old));
    expect(opened.id).toBe(built.id);
    expect(opened.variants.dark.bg).toBe(built.variants.dark.bg);
    expect(opened.variants.light.accent).toBe(built.variants.light.accent);
    expect(parseTheme(JSON.stringify(opened))).toEqual(opened);
    expect(() => parseTheme(JSON.stringify({ ...old, script: 1 }))).toThrow();
  });
  it("gives the terminal a readable palette from the theme", () => {
    for (const mode of ["light", "dark"] as const) {
      const theme = buildTheme(local("Solarized")!);
      const ansi = ansiColors(theme, mode);
      for (const name of ["red", "green", "yellow", "blue", "magenta", "cyan", "brightBlack"] as const)
        expect(contrast(ansi[name], theme.variants[mode].bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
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
    const d = offline("", refs, "#121212")!;
    expect(d.colors.dark.secondary).toBe("#abcd00");
    expect(d.colors.dark.accent).toBe("#121212");
    expect(d.colors.light.accent).toBe("#121212");
    expect(JSON.stringify(buildTheme(d))).not.toContain("private");
  });
  it("accepts structured provider output only", () => {
    const payload = {
      name: starter.name,
      appearance: "dark",
      ...starter.colors,
      ...starter.wallpapers,
      script: "ignore",
      home: { ...starter.wallpapers.home, density: 500 },
    };
    const d = fromAI(
      `Here is your theme:\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\nEnjoy!`,
      "#416adb",
    );
    expect(d.wallpapers.home.density).toBe(100);
    expect(d.colors.dark.accent).toBe("#416adb");
    expect(d.appearance).toBe("dark");
    expect(d).not.toHaveProperty("script");
    expect(() => fromAI("oops", "")).toThrow();
    expect(() => fromAI(JSON.stringify({ name: "No colors" }), "")).toThrow();
    const loose = fromAI(
      JSON.stringify({
        dark: { background: "#123", accent: "FF8800", syntax: { function: "#0af8", bad: "#fff" } },
        home: { effect: "html" },
      }),
      "",
    );
    expect(loose.colors.dark.background).toBe("#112233");
    expect(loose.colors.dark.accent).toBe("#ff8800");
    expect(loose.colors.dark.syntax).toEqual({ callable: "#00aaff" });
    expect(loose.wallpapers.home.effect).toBe("none");
    expect(contrast(loose.colors.light.background, "#000000")).toBeGreaterThan(15);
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
      { colors: { ...t.colors, dark: { ...t.colors.dark, accent: "url(http://invalid)" } } },
      { colors: { ...t.colors, dark: { ...t.colors.dark, script: "#ffffff" } } },
      { prompt: "unsafe" },
      { variants: {} },
      { wallpapers: { home: { effect: "script" } } },
    ]) {
      expect(() => parseTheme(JSON.stringify({ ...t, ...patch }))).toThrow();
    }
    expect(() =>
      parseTheme(JSON.stringify({ ...t, appearance: "sepia" })),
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
        buildTheme({
          ...starter,
          colors: { light: same(accent), dark: same(accent) },
        }).variants,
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
      {
        ...starter,
        colors: {
          light: { ...starter.colors.light, accent: "#ee4477" },
          dark: { ...starter.colors.dark, accent: "#ee4477" },
        },
      },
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
