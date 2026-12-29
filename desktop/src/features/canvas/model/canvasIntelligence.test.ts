import { stylePatch } from "./canvasProject";
import { it, expect } from "vitest";
import {
  designSystem,
  journey,
  mergePart,
  versionChanges,
} from "./canvasIntelligence";
import {
  framework,
  rangeFor,
  projectPatch,
  componentMarkup,
} from "./canvasProject";
import { localApp } from "./canvasLocal";
import type { DesignFrame } from "./types";

const frame: DesignFrame = {
  id: "a",
  title: "Home",
  x: 0,
  y: 0,
  width: 300,
  height: 600,
  revision: 1,
  layers: {
    roots: ["button"],
    nodes: [
      {
        id: "button",
        type: "element",
        tag: "button",
        attributes: { style: "color: #abcdef; border-radius: 5px" },
        children: ["label"],
      },
      { id: "label", type: "text", text: "Go" },
    ],
  },
};
it("keeps source code outside the reviewed region intact", () => {
  const source =
    "export default function Page(){\r\nreturn (<main>Home</main>);\r\n}";
  const kind = framework("/app/page.tsx", source);
  expect(kind).toBe("Next.js");
  const patch = projectPatch(
    source,
    ...rangeFor(source, kind),
    componentMarkup(frame, kind),
  );
  expect(patch.next).toContain("return (<button");
  expect(patch.next.endsWith("</button>);\r\n}")).toBe(true);
  expect(rangeFor(source + source, kind)).toEqual([0, 0]);
  expect(() => projectPatch(source, 0, 1, "<p/>")).toThrow();
});
it("scopes capture to local apps", () => {
  expect(localApp("http://[::1]:4000/x").pathname).toBe("/x");
  for (const url of [
    "https://localhost.example.org",
    "file:///tmp/test",
    "http://u:p@localhost:3000",
  ])
    expect(() => localApp(url)).toThrow();
});
it("copies independent nested layers and reports changes", () => {
  const target = mergePart(frame, frame, "button");
  expect(new Set(target.layers.nodes.map((n) => n.id)).size).toBe(4);
  expect(versionChanges(frame, target)).toHaveLength(2);
  expect(frame.layers.nodes).toHaveLength(2);
  expect(designSystem([frame]).Colors).toEqual([["#abcdef", 1]]);
});
it("distinguishes ends from disconnected screens", () => {
  expect(
    journey(
      [frame, { ...frame, id: "b" }, { ...frame, id: "c" }],
      [
        {
          from: "a",
          to: "b",
          layer: "button",
          trigger: "Click",
          motion: "Smart",
        },
      ],
      "a",
    ).map((s) => s.status),
  ).toEqual(["Connected", "End", "Unreachable"]);
});

it("reuses the original component and preserves event handlers when applying a style attribute", () => {
  const attr = "style={{ padding: 8 }}";
  const source = "<Button onClick={pay} " + attr + ">Pay</Button>";
  const start = source.indexOf(attr);
  const result = stylePatch(source, start, start + attr.length, frame, "React");
  expect(result.next).toContain("<Button onClick={pay} style={{");
  expect(result.next).toContain("#abcdef");
  expect(result.next.endsWith(">Pay</Button>")).toBe(true);
  expect(() => stylePatch(source, 0, source.length, frame, "React")).toThrow();
});

import { canLink, instanceId } from "./canvasInstances";
import { linkedEdits } from "./canvasStudio";
import { pixelDifference, styleCandidate } from "./canvasCorrection";
import { canvasMessageStream, draftInput } from "./canvasStream";

it("keeps split transport markers and preview payloads out of chat", () => {
  const events: { id: string; partialJson: string }[] = [];
  const send = canvasMessageStream("turn", (e) => events.push(e));
  const raw = JSON.stringify({
    workId: "w",
    pageId: "p",
    html: "<div>Go</div>",
  });
  const body =
    "A<<<canvas-preview>>>" +
    raw +
    "<<<end-preview>>>B<<<canvas-preview>>>" +
    raw +
    "<<<end-preview>>>C<<";
  expect([...body].map(send).join("") + send(null)).toBe("ABC<<");
  expect(new Set(events.map((e) => e.id)).size).toBe(2);
  expect(events.some((e) => draftInput(e.partialJson)?.html === "<div>G")).toBe(
    true,
  );
  expect(
    send("<<<canvas-preview>>>{" + "x".repeat(280000) + "<<<end-preview>>>OK"),
  ).toBe("OK");
});
it("propagates nested instance edits in dependency order and preserves local properties", () => {
  const b = mergePart(
    { ...frame, id: "b" },
    frame,
    "button",
    "button",
    "inner",
  );
  const c = mergePart({ ...frame, id: "c" }, b, "button", "button", "outer");
  const links = [
    {
      source: "a",
      target: "b",
      part: "button",
      root: "inner",
      overrides: ["inner"],
    },
    { source: "b", target: "c", part: "button", root: "outer", overrides: [] },
  ];
  expect(canLink("c", "a", {}, links)).toBe(false);
  const changed = structuredClone(frame);
  Object.assign(changed.layers.nodes[1], { text: "Continue" });
  Object.assign(changed.layers.nodes[0], {
    attributes: { style: "color:red" },
  });
  const result = linkedEdits([c, b, frame], [changed], {}, links);
  expect(result.map((f) => f.id)).toEqual(["a", "b", "c"]);
  expect(result[1].layers.nodes.find((n) => n.id === "inner")).toMatchObject({
    attributes: { style: "color: #abcdef; border-radius: 5px" },
  });
  const key = instanceId(
    "outer",
    "button",
    instanceId("inner", "button", "label"),
  );
  expect(result[2].layers.nodes.find((n) => n.id === key)).toMatchObject({
    text: "Continue",
  });
});
it("matches only selected style groups and measures differing pixels", () => {
  const target = structuredClone(frame);
  Object.assign(target.layers.nodes[0], {
    attributes: { style: "color:red; padding:8px" },
  });
  const candidate = styleCandidate(frame, target, /^color/);
  expect(candidate.layers.nodes[0]).toMatchObject({
    attributes: { style: "border-radius:5px;color:red" },
  });
  expect(
    pixelDifference(
      new Uint8ClampedArray(8),
      new Uint8ClampedArray([12, 0, 0, 0, 13, 0, 0, 0]),
    ),
  ).toBe(50);
});

import { linkedStyle } from "./canvasProject";
it("reads literal styles inside interactive components without evaluating expressions", () => {
  expect(linkedStyle('style={{ color: "red", padding: 12 }}', "React")).toMatch(
    /padding:\s*12px/,
  );
  expect(linkedStyle('style="padding:8px"', "Vue")).toBe("padding:8px");
  expect(() =>
    linkedStyle("style={{ padding: props.size }}", "Next.js"),
  ).toThrow();
  expect(() => linkedStyle('style="color:{theme}"', "Svelte")).toThrow();
});

import { verifyRunningPatch } from "./canvasCorrection";
it("waits for a stable improvement after hot reload, ignoring transient scores", async () => {
  const scores = [38, 38, 38, 0, 24, 24],
    writes: boolean[] = [];
  const report = await verifyRunningPatch(
    async () => scores.shift()!,
    async (restore) => {
      writes.push(restore);
    },
    () => {},
    async () => {},
  );
  expect(report).toEqual({ before: 38, score: 24 });
  expect(writes).toEqual([false]);
});
it("restores a visually worse edit and surfaces concurrent file conflicts", async () => {
  const writes: boolean[] = [];
  await expect(
    verifyRunningPatch(
      async () => (writes.length ? 60 : 20),
      async (restore) => {
        writes.push(restore);
      },
      () => {},
      async () => {},
    ),
  ).rejects.toThrow("Original source restored");
  expect(writes).toEqual([false, true]);
  await expect(
    verifyRunningPatch(
      async () => 20,
      async (restore) => {
        if (restore) throw Error("changed");
      },
      () => {},
      async () => {},
    ),
  ).rejects.toThrow("safely");
});
