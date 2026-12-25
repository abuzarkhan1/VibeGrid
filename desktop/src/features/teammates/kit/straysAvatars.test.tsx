// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { MascotShape, TeammateStatus } from "../model/types";
import { Mascot, mascotPhase } from "./Mascot";
import {
  SOVEREIGN_BISQUE,
  STRAYS_FORMS,
  STRAYS_SHAPES,
  normalizeHexColor,
  straysFaceSpec,
  straysFramingForPx,
  straysHeadPath,
  straysTones,
  straysViewBox,
} from "./mascotAvatars";
import { moodForStatus, type MascotMood } from "./mood";

const ALL_MOODS: readonly MascotMood[] = ["idle", "working", "happy", "done", "waiting", "paused"];
const HEX_RE = /^#[0-9a-f]{6}$/;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.documentElement.removeAttribute("data-motion");
});

describe("Strays sculpt geometry and palettes", () => {
  it("maps all 11 MascotShape keys to named Strays sculpts with valid geometry", () => {
    expect(STRAYS_SHAPES).toHaveLength(11);
    for (const shape of STRAYS_SHAPES) {
      const form = STRAYS_FORMS[shape];
      expect(form?.name).toBeTruthy();
      expect(straysHeadPath(shape).startsWith("M")).toBe(true);
      expect(straysHeadPath(shape).trim().endsWith("Z")).toBe(true);
      const fs = straysFaceSpec(shape);
      expect(fs.rx).toBeGreaterThan(fs.lx);
      expect(fs.ew).toBeGreaterThan(5);
      for (const framing of ["bust", "full"] as const) {
        const parts = straysViewBox(shape, framing).split(" ").map(Number);
        expect(parts).toHaveLength(4);
        expect(parts.every((n) => Number.isFinite(n))).toBe(true);
        expect(parts[2]).toBeGreaterThan(80);
        expect(parts[3]).toBeGreaterThan(80);
      }
    }
    expect(STRAYS_FORMS.vibegrid.name).toBe("Sovereign");
  });

  it("normalizes custom hex and rgb colors and derives a full vinyl tonal ramp", () => {
    expect(normalizeHexColor("#f60")).toBe("#ff6600");
    expect(normalizeHexColor("rgb(45, 100, 214)")).toBe("#2d64d6");
    expect(normalizeHexColor("not-a-color")).toBe("#1a80fa");
    const tones = straysTones("#2d64d6");
    for (const value of Object.values(tones)) expect(value).toMatch(HEX_RE);
    expect(tones.base).toBe("#2d64d6");
    expect(new Set([tones.hi, tones.lit, tones.shade, tones.deep]).size).toBe(4);
    expect(straysTones(SOVEREIGN_BISQUE).base).toBe(SOVEREIGN_BISQUE);
  });

  it("uses bust framing for compact bubble icons and full vinyl bodies for showcase sizes", () => {
    expect(straysFramingForPx(14)).toBe("bust");
    expect(straysFramingForPx(22)).toBe("bust");
    expect(straysFramingForPx(30)).toBe("bust");
    expect(straysFramingForPx(44)).toBe("full");
    expect(straysFramingForPx(88)).toBe("full");
  });

  it("maps every teammate status onto a supported Strays mood", () => {
    const statuses: readonly TeammateStatus[] = ["idle", "working", "waiting", "paused"];
    const moods = new Set(statuses.map((s) => moodForStatus(s)));
    moods.add(moodForStatus("idle", { doneRecently: true }));
    moods.add(moodForStatus("idle", { happy: true }));
    for (const m of moods) expect(ALL_MOODS).toContain(m);
  });

  it("keeps mascotPhase deterministic", () => {
    expect(mascotPhase("tm-1")).toBe(mascotPhase("tm-1"));
    expect(mascotPhase("tm-1")).not.toBe(mascotPhase("tm-2"));
  });
});

describe("Mascot Strays rendering", () => {
  it("renders inline SVG for every shape and mood with unique definition IDs", async () => {
    const entries: Array<{ shape: MascotShape; mood: MascotMood }> = [];
    for (const shape of STRAYS_SHAPES) {
      for (const mood of ALL_MOODS) entries.push({ shape, mood });
    }
    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          entries.map(({ shape, mood }, i) =>
            createElement(Mascot, { key: `${shape}-${mood}`, shape, color: "#2d64d6", size: 48, mood, seed: `s-${i}` }),
          ),
        ),
      );
    });

    const mates = Array.from(container.querySelectorAll(".tm-mate"));
    expect(mates).toHaveLength(entries.length);
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.querySelectorAll("svg.tm-mate__svg")).toHaveLength(entries.length);

    const ids = Array.from(container.querySelectorAll("svg.tm-mate__svg [id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);

    const urlRefs = Array.from(container.querySelectorAll("svg.tm-mate__svg *")).flatMap((el) => {
      const out: string[] = [];
      for (const attr of Array.from(el.attributes)) {
        const m = attr.value.match(/^url\(#([^)]+)\)$/);
        if (m) out.push(m[1]!);
      }
      return out;
    });
    const idSet = new Set(ids);
    for (const ref of urlRefs) expect(idSet.has(ref)).toBe(true);
  });

  it("renders Sovereign in bisque for Main regardless of stored shape and color", async () => {
    await act(async () => {
      root.render(createElement(Mascot, { shape: "circle", color: "#1a80fa", size: 60, kind: "main", main: true }));
    });
    const mate = container.querySelector(".tm-mate")!;
    expect(mate.getAttribute("data-sculpt")).toBe("vibegrid");
    expect(mate.getAttribute("data-figure")).toBe("Sovereign");
    const baseStop = mate.querySelector("radialGradient.tm-mate__grad stop:nth-child(3)")!;
    expect(baseStop.getAttribute("stop-color")).toBe(SOVEREIGN_BISQUE);
  });

  it("preserves still mode and reduced-motion animation suppression", async () => {
    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement(Mascot, { shape: "star", color: "#dca02b", size: 60, seed: "still-one", still: true }),
          createElement(Mascot, { shape: "star", color: "#dca02b", size: 60, seed: "alive-one" }),
          createElement(Mascot, { shape: "star", color: "#dca02b", size: 18, seed: "tiny-one" }),
        ),
      );
    });
    const mates = container.querySelectorAll(".tm-mate");
    expect(mates[0]!.classList.contains("tm-mate--alive")).toBe(false);
    expect(mates[1]!.classList.contains("tm-mate--alive")).toBe(true);
    expect(mates[2]!.classList.contains("tm-mate--alive")).toBe(false);
    expect(mates[2]!.getAttribute("data-framing")).toBe("bust");

    const blinkDelays = Array.from(mates[1]!.querySelectorAll(".tm-mate__blink")).map(
      (el) => getComputedStyle(el).animationDelay,
    );
    expect(blinkDelays).toHaveLength(2);

    document.documentElement.setAttribute("data-motion", "reduced");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const blinkAnimations = Array.from(mates[1]!.querySelectorAll(".tm-mate__blink")).map(
      (el) => getComputedStyle(el).animationName,
    );
    for (const name of blinkAnimations) expect(name === "none" || name === "").toBe(true);
  });
});
