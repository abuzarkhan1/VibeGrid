import { describe, expect, it } from "vitest";
import {
  collectSelectionColors,
  inspectorTargets,
  parentLayerId,
  resolveElementTargets,
  targetHasText,
} from "./inspectorTargets";
import type { DesignFrame, DesignLayerTree } from "../model/types";

const tree: DesignLayerTree = {
  roots: ["card", "solo"],
  nodes: [
    {
      type: "element",
      id: "card",
      tag: "div",
      attributes: {
        style: "background-color: #102030; color: rgba(255, 255, 255, 0.5)",
      },
      children: ["heading", "body"],
    },
    {
      type: "element",
      id: "heading",
      tag: "h1",
      attributes: { style: "color: #102030; font-size: 32px" },
      children: ["title"],
    },
    { type: "text", id: "title", text: "Hello" },
    { type: "element", id: "body", tag: "p", attributes: {}, children: ["copy"] },
    { type: "text", id: "copy", text: "Body" },
    {
      type: "element",
      id: "solo",
      tag: "div",
      attributes: { style: "color: #ffffff" },
      children: [],
    },
  ],
};

function frame(overrides: Partial<DesignFrame> = {}): DesignFrame {
  return {
    id: "f1",
    title: "Hero",
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    revision: 1,
    style: "background-color: #000000",
    layers: tree,
    ...overrides,
  };
}

describe("inspector targets", () => {
  it("resolves text layers to their parent element and dedupes targets", () => {
    const hero = frame();
    expect(parentLayerId(hero, "title")).toBe("heading");
    expect(parentLayerId(hero, "card")).toBeNull();
    const targets = resolveElementTargets(hero, {
      frameIds: [],
      layerIds: ["title", "heading"],
      activeFrameId: "f1",
    });
    expect(targets.map((layer) => layer.id)).toEqual(["heading"]);
  });

  it("keeps element layers and ignores selections from another frame", () => {
    const hero = frame();
    expect(
      resolveElementTargets(hero, {
        frameIds: [],
        layerIds: ["solo", "missing"],
        activeFrameId: "f1",
      }).map((layer) => layer.id),
    ).toEqual(["solo"]);
    expect(
      resolveElementTargets(hero, {
        frameIds: [],
        layerIds: ["title"],
        activeFrameId: "f2",
      }),
    ).toEqual([]);
    expect(
      resolveElementTargets(null, { frameIds: [], layerIds: ["title"] }),
    ).toEqual([]);
  });

  it("builds layer targets from inline styles and frame targets for frame selections", () => {
    const hero = frame();
    const layerTargets = inspectorTargets(hero, {
      frameIds: [],
      layerIds: ["title"],
      activeFrameId: "f1",
    });
    expect(layerTargets).toHaveLength(1);
    expect(layerTargets[0]).toMatchObject({
      id: "heading",
      kind: "layer",
      style: { color: "#102030", "font-size": "32px" },
    });
    const frameTargets = inspectorTargets(hero, {
      frameIds: ["f1"],
      layerIds: [],
      activeFrameId: "f1",
    });
    expect(frameTargets).toEqual([
      {
        id: "f1",
        kind: "frame",
        style: { "background-color": "#000000" },
      },
    ]);
    expect(inspectorTargets(hero, { frameIds: [], layerIds: [] })).toEqual([]);
    expect(inspectorTargets(null, { frameIds: ["f1"], layerIds: [] })).toEqual([]);
  });

  it("collects unique colors across targets with the properties that use them", () => {
    const hero = frame();
    const targets = inspectorTargets(hero, {
      frameIds: [],
      layerIds: ["card", "heading", "solo"],
      activeFrameId: "f1",
    });
    const colors = collectSelectionColors(targets);
    expect(colors.map((entry) => entry.css)).toEqual([
      "#102030",
      "#ffffff80",
      "#ffffff",
    ]);
    expect(colors[0].properties).toEqual(["background-color", "color"]);
    expect(colors[1].properties).toEqual(["color"]);
    expect(colors[2].properties).toEqual(["color"]);
  });

  it("detects whether an element subtree contains text", () => {
    const hero = frame();
    const [card, solo] = resolveElementTargets(hero, {
      frameIds: [],
      layerIds: ["card", "solo"],
      activeFrameId: "f1",
    });
    expect(targetHasText(hero, card)).toBe(true);
    expect(targetHasText(hero, solo)).toBe(false);
  });
});
