import { expect, it } from "vitest";
import { draftInput } from "./canvasStream";
import {
  linksFor,
  linkedEdits,
  reflow,
  snapFrame,
  arrange,
  styleNode,
  syncFrame,
  palettes,
  themed,
} from "./canvasStudio";
import type { DesignFrame } from "./types";
const frame: DesignFrame = {
  id: "home",
  title: "Home",
  width: 1200,
  height: 800,
  x: 0,
  y: 0,
  revision: 1,
  layers: {
    roots: ["a"],
    nodes: [
      {
        id: "a",
        type: "element",
        tag: "button",
        attributes: {
          "data-name": "Pay → Cart · Loading",
          style:
            "display:grid;grid-template-columns:1fr 1fr;width:1200px;gap:40px",
        },
      },
    ],
  },
};
const cart = {
  ...frame,
  id: "cart",
  title: "Cart · Loading",
  x: 1300,
  layers: { roots: [], nodes: [] },
};
it("reads incomplete markup while ignoring embedded JSON and broken escapes", () => {
  const args = {
    workId: "w",
    pageId: "p",
    title: 'quote "x"',
    html: '<div id="a">\nHello</div>',
  };
  const raw = JSON.stringify(args);
  expect(draftInput(raw.slice(0, -8))?.html).toContain("Hello");
  expect(draftInput(raw)?.title).toBe(args.title);
  expect(
    draftInput(raw.slice(0, raw.indexOf("\\n") + 1))?.html,
  ).toBeUndefined();
  expect(draftInput('{"html":"x"}')).toBeNull();
});
it("prefers explicit wires over matching named links", () => {
  const result = linksFor([frame, cart], []);
  expect(result[0].to).toBe("cart");
  expect(linksFor([frame, cart], [{ ...result[0], motion: "Slide" }])).toEqual([
    { ...result[0], motion: "Slide" },
  ]);
});
it("keeps device geometry and overrides when publishing", () => {
  const phone = { ...reflow(frame, 390, 800), id: "phone" };
  expect(JSON.stringify(phone)).toContain("minmax(0,1fr)");
  const modified = {
    ...phone,
    layers: {
      roots: ["a"],
      nodes: [styleNode(phone.layers.nodes[0], { color: "red" })],
    },
  };
  const refresh = syncFrame(frame, modified, {
    source: frame.id,
    overrides: ["a"],
    kind: "device",
  });
  expect(refresh.width).toBe(390);
  expect(JSON.stringify(refresh)).toContain("red");
  expect(JSON.stringify(frame)).not.toContain("red");
  expect(JSON.stringify(themed(frame, palettes.Dark))).toContain(
    palettes.Dark.Accent,
  );
});
it("snaps in screen pixels and distributes selected screens", () => {
  expect(snapFrame({ ...frame, x: 99 }, [cart], 1).x).toBe(100);
  expect(snapFrame({ ...frame, x: 96 }, [cart], 2).x).toBe(96);
  expect(
    arrange(
      [frame, { ...cart, x: 1050 }, { ...cart, x: 3000 }],
      "x",
      "space",
    )[1].x,
  ).toBe(1500);
});

it("centers a frame between neighbors within snapping distance", () => {
  const middle = { ...frame, id: "mid", x: 1303 };
  const right = { ...frame, id: "right", x: 2600 };
  const result = snapFrame(middle, [frame, right], 1);
  expect(result.x).toBe(1300);
  expect(result.gaps).toEqual([100]);
});
it("syncs nested components once and preserves locks and overrides", () => {
  const target = { ...frame, id: "two" };
  const third = { ...target, id: "three" };
  const locked = { ...target, id: "four", locked: true };
  const changed = {
    ...frame,
    layers: {
      ...frame.layers,
      nodes: frame.layers.nodes.map((n) => ({
        ...n,
        attributes: { style: "color:red" },
      })),
    },
  };
  const link = (source: string, overrides: string[] = []) => ({
    kind: "instance" as const,
    source,
    overrides,
  });
  const result = linkedEdits([frame, target, third, locked], [changed], {
    home: link("three"),
    two: link("home"),
    three: link("two", ["a"]),
    four: link("two"),
  });
  expect(result.map((f) => f.id)).toEqual(["home", "two", "three"]);
  expect(result[1].layers).toEqual(changed.layers);
  expect(result[2].layers).toEqual(frame.layers);
});

it("keeps complete operations and previews unfinished text without evaluating partial JSON", async () => {
  const { draftOperations } = await import("./canvasStream");
  const first = { op: "set_styles", layerId: "a", styles: { color: "red" } };
  const raw =
    '{"operations":[' +
    JSON.stringify(first) +
    ',{"op":"set_text","layerId":"b","text":"a } ] {';
  expect(draftOperations(raw)).toEqual([
    first,
    { op: "set_text", layerId: "b", text: "a } ] {" },
  ]);
  expect(draftOperations(raw + "\\")).toEqual([first]);
  expect(draftOperations(raw + '"}]}')).toHaveLength(2);
});
