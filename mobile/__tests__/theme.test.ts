import { contrast, mix, readable } from "../src/ui/color"
import {
  AMOLED,
  contrastIssues,
  corrected,
  DARK,
  LIGHT,
  PAIRS,
  type Palette,
  PALETTE_KEYS,
  theme,
} from "../src/ui/tokens"
import { dirty, edit, openEditor, saveProblem } from "../src/ui/themes/editor"
import { fromDesktop, fromSystem, resolveTheme, type ThemeChoice } from "../src/ui/themes/presets"
import { ART, SIGNATURE_DARK, SIGNATURE_LIGHT } from "../src/ui/themes/signature"
import { DEFAULTS, parsePreferences } from "../src/state/preferences"

test.each([
  ["light", LIGHT],
  ["dark", DARK],
  ["amoled", AMOLED],
  ["signature light", SIGNATURE_LIGHT],
  ["signature dark", SIGNATURE_DARK],
] as const)("%s passes every contrast pair", (_, palette) => {
  expect(contrastIssues(palette)).toEqual([])
})

test("high contrast never lowers readability", () => {
  for (const [dark, palette] of [
    [false, LIGHT],
    [true, DARK],
  ] as const) {
    const strong = theme("x", "x", dark, palette, true)
    expect(contrast(strong.muted, strong.surface)).toBeGreaterThanOrEqual(
      contrast(palette.muted, palette.surface),
    )
  }
})

function random(seed: number) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

test("any custom palette is corrected to readable text", () => {
  const next = random(7)
  for (let round = 0; round < 150; round += 1) {
    const base = next() < 0.5 ? next() * 60 : 185 + next() * 45
    const near = () =>
      `#${[0, 0, 0]
        .map(() =>
          Math.round(base + next() * 25)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`
    const any = () =>
      `#${Math.floor(next() * 0xffffff)
        .toString(16)
        .padStart(6, "0")}`
    const backs = new Set(PAIRS.map(pair => pair.back))
    const palette = Object.fromEntries(
      PALETTE_KEYS.map(key => [key, backs.has(key) && key !== "action" ? near() : any()]),
    ) as Palette
    expect(contrastIssues(corrected(palette))).toEqual([])
  }
})

test("a readable color is left alone", () => {
  expect(readable("#000000", ["#FFFFFF"], 4.5)).toBe("#000000")
})

test("a desktop theme with a bad color is refused", () => {
  const colors = { bg: "#101010", surface: "#181818", raised: "#202020", text: "#F0F0F0", accent: "#333333" }
  expect(
    fromDesktop({ version: 1, name: "Night", dark: true, colors: { ...colors, bg: "url(x)" } }),
  ).toBeNull()
  const imported = fromDesktop({ version: 1, name: "Night", dark: true, colors })
  expect(imported && contrastIssues(imported.palette)).toEqual([])
})

test("system colors stay readable", () => {
  const system = { accent: "#FFD54F", accentLight: "#5D4037", neutral: "#444444", neutralLight: "#EEEEEE" }
  for (const dark of [true, false]) expect(contrastIssues(fromSystem(system, dark).palette)).toEqual([])
})

test("a missing custom theme falls back to the system choice", () => {
  const resolved = resolveTheme({
    choice: "custom:gone",
    systemDark: true,
    strong: false,
    saved: [],
    desktop: null,
    system: null,
  })
  expect(resolved.id).toBe("dark")
})

test("the editor refuses bad values, undoes and resets", () => {
  const start = openEditor({ id: "a", name: "Mine", dark: true, palette: DARK })
  expect(edit(start, { kind: "color", key: "text", value: "red" })).toBe(start)
  const dim = edit(start, { kind: "color", key: "text", value: "#222222" })
  expect(saveProblem(dim.current)).toMatch(/hard to read/)
  expect(dirty(dim)).toBe(true)
  expect(edit(dim, { kind: "undo" }).current).toEqual(start.current)
  expect(edit(dim, { kind: "reset" }).current).toEqual(start.current)
  expect(saveProblem(start.current)).toBeNull()
})

const resolve = (choice: ThemeChoice, systemDark = false, strong = false) =>
  resolveTheme({ choice, systemDark, strong, saved: [], desktop: null, system: null })

test("Signature is the default and follows the phone", () => {
  expect(DEFAULTS.theme).toBe("signature")
  expect(resolve("signature", false).dark).toBe(false)
  expect(resolve("signature", true).dark).toBe(true)
  expect(resolve("signature-dark", false).dark).toBe(true)
  expect(resolve("signature-light", true).dark).toBe(false)
  expect(resolve("system", true).art).toBeNull()
})

test("the old default moves to Signature once and a chosen theme stays", () => {
  expect(parsePreferences({ theme: "system" }).theme).toBe("signature")
  expect(parsePreferences({ theme: "system", design: 2 }).theme).toBe("system")
  for (const theme of ["light", "dark", "amoled", "dynamic", "desktop", "custom:a"])
    expect(parsePreferences({ theme }).theme).toBe(theme)
  const kept = parsePreferences(JSON.parse(JSON.stringify({ ...parsePreferences({}), theme: "system" })))
  expect(kept.theme).toBe("system")
})

test.each(["light", "dark"] as const)("Signature %s keeps its art readable", shade => {
  const look = resolve(`signature-${shade}`)
  const art = ART[shade]
  for (const back of [look.canvas, look.card, look.rail, look.raised, look.composer]) {
    for (const front of [look.link, look.working, look.asking, look.muted])
      expect(contrast(front, back)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(look.signal, back)).toBeGreaterThanOrEqual(3)
  }
  for (const plate of Object.values(art.plates))
    expect(contrast(plate.ink, plate.back)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(art.press.front, art.press.back)).toBeGreaterThanOrEqual(4.5)
  const top = art.sky[0]?.color ?? look.canvas
  for (const glow of art.glows) {
    const back = mix(top, glow.color, glow.opacity)
    for (const front of [look.text, look.muted, look.link, look.attention, look.danger, look.positive])
      expect(contrast(front, back)).toBeGreaterThanOrEqual(4.5)
  }
})

test("high contrast turns the Signature art off", () => {
  const strong = resolve("signature", false, true)
  expect(strong.art).toBeNull()
  expect(contrast(strong.line, strong.canvas)).toBeGreaterThanOrEqual(3)
})
