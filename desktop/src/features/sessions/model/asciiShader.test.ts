import { describe, expect, it } from "vitest";
import {
  CELL_ASPECT,
  CELL_HEIGHT,
  FRAGMENT_SOURCE,
  GLYPHS,
  REVEAL_BAND,
  UNIFORM_NAMES,
  VERTEX_SOURCE,
  glyphAtlasLayout,
} from "./asciiShader";

const SHADER_SOURCE = `${VERTEX_SOURCE}\n${FRAGMENT_SOURCE}`;

describe("ascii shader field", () => {
  it("declares every uniform the renderer sets", () => {
    for (const name of UNIFORM_NAMES) {
      expect(SHADER_SOURCE).toMatch(
        new RegExp(`uniform\\s+\\w+\\s+${name}(?:\\s*\\[\\d+\\])?;`),
      );
    }
  });

  it("replaces pointer hover with click ripples", () => {
    expect(SHADER_SOURCE).not.toContain("uPointer");
    expect(SHADER_SOURCE).not.toContain("uGlowRadius");
    expect(SHADER_SOURCE).not.toContain("rippleReach");
    expect(VERTEX_SOURCE).toContain("uRipples");
    expect(VERTEX_SOURCE).toContain("uRipplePhaseB");
    expect(VERTEX_SOURCE).toContain("2400.0");
  });

  it("evaluates the field per cell and samples one glyph per fragment", () => {
    expect(VERTEX_SOURCE.startsWith("#version 300 es")).toBe(true);
    expect(FRAGMENT_SOURCE.startsWith("#version 300 es")).toBe(true);
    expect(VERTEX_SOURCE).toContain("gl_InstanceID");
    expect(FRAGMENT_SOURCE).toContain("uniform sampler2D uGlyphs;");
    // One atlas read: glyphs never crossfade into a ghosted pair.
    expect(FRAGMENT_SOURCE.match(/texture\(uGlyphs/g)?.length).toBe(1);
  });

  it("keeps the decode band narrow enough to read as a sweep", () => {
    expect(REVEAL_BAND).toBeGreaterThan(0);
    expect(REVEAL_BAND).toBeLessThan(0.2);
  });

  it("orders the glyph ramp from least ink to most, starting with a space", () => {
    expect(GLYPHS[0]).toBe(" ");
    expect(GLYPHS.length).toBeGreaterThanOrEqual(10);
    expect(GLYPHS[GLYPHS.length - 1]).toBe("@");
    // Contour marks carry the band structure; letters such as `x` read as noise.
    expect(GLYPHS).toContain("-");
    expect(GLYPHS).toContain("=");
    expect(GLYPHS).not.toContain("x");
  });

  it("keeps character cells taller than they are wide", () => {
    expect(CELL_ASPECT).toBeLessThan(1);
    expect(CELL_HEIGHT).toBeGreaterThanOrEqual(10);
  });

  it("pads glyph tiles so bilinear sampling cannot bleed between neighbours", () => {
    const layout = glyphAtlasLayout(GLYPHS.length, 28);
    expect(layout.pad).toBeGreaterThanOrEqual(2);
    expect(layout.stride).toBe(layout.tileWidth + layout.pad * 2);
    expect(layout.width).toBe(GLYPHS.length * layout.stride);
    expect(layout.height).toBe(layout.tileHeight + layout.pad * 2);
    expect(layout.tileWidth / layout.tileHeight).toBeCloseTo(CELL_ASPECT, 1);
  });

  it("rasterises the atlas at the cell's device-pixel height", () => {
    expect(glyphAtlasLayout(GLYPHS.length, 14).tileHeight).toBe(14);
    expect(glyphAtlasLayout(GLYPHS.length, 28).tileHeight).toBe(28);
    // Atlas scale follows the cell, so glyphs are never minified into aliasing.
    expect(glyphAtlasLayout(GLYPHS.length, 28).width).toBeGreaterThan(
      glyphAtlasLayout(GLYPHS.length, 14).width,
    );
  });
});
