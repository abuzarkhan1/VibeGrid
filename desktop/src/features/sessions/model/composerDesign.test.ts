import { describe, expect, it } from "vitest";
import { defaults, designStyle, parseDesign } from "./composerDesign";

describe("composer design", () => {
  it("restores known settings independently and discards invalid values", () => {
    expect(parseDesign("broken")).toEqual(defaults);
    expect(
      parseDesign(
        JSON.stringify({
          toolbar: "Top",
          height: 9000,
          width: 0,
          mic: "Off",
          count: "true",
          surface: "Tint",
          accent: "url(file:///tmp)",
          somethingElse: true,
        }),
      ),
    ).toEqual({ ...defaults, toolbar: "Top", surface: "Tint" });
  });
  it("keeps action text readable on custom accents", () => {
    for (const [accent, ink] of [
      ["#ffffff", "#000"],
      ["#000000", "#fff"],
    ]) {
      expect(designStyle({ ...defaults, accent })).toMatchObject({
        "--cd-ink": ink,
      });
    }
  });
  it("treats -1 as automatic and migrates legacy 0 defaults", () => {
    expect(
      parseDesign(
        JSON.stringify({ v: 2, radius: -1, inset: -1, size: -1, leading: -1, gap: -1 }),
      ),
    ).toMatchObject({
      radius: -1,
      inset: -1,
      size: -1,
      leading: -1,
      gap: -1,
    });
    expect(
      parseDesign(
        JSON.stringify({ radius: 0, inset: 0, size: 0, leading: 0, gap: 0 }),
      ),
    ).toMatchObject({
      radius: -1,
      inset: -1,
      size: -1,
      leading: -1,
      gap: -1,
    });
    expect(
      parseDesign(
        JSON.stringify({ v: 2, radius: 0, inset: 5, size: 11, leading: 17, gap: 0 }),
      ),
    ).toMatchObject({
      radius: 0,
      inset: 5,
      size: 11,
      leading: 17,
      gap: 0,
    });
  });
  it("omits variables for automatic metrics", () => {
    const style = designStyle(defaults);
    expect(style).toMatchObject({
      "--composer-radius": undefined,
      "--cd-inset": undefined,
      "--cd-size": undefined,
      "--cd-leading": undefined,
      "--cd-gap": undefined,
    });
  });
});
