import {
  createCanvasRenderer,
  type CanvasRenderer,
} from "../../src/features/canvas/ui/editor/canvasRenderer";
import type { DesignFrame } from "../../src/features/canvas/model/types";

const HERO_PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const ASSETS: Record<string, string> = {
  "hero-1": HERO_PIXEL,
};

function resolveAsset(id: string): string | null {
  return ASSETS[id] ?? null;
}

function buildFrame(): DesignFrame {
  return {
    id: "frame-1",
    title: "Home",
    x: 0,
    y: 0,
    width: 320,
    height: 240,
    revision: 1,
    // Frame-root declarations; unsafe declarations are dropped by the renderer.
    style:
      "letter-spacing: 3px; background-color: #112233; cursor: pointer; position: fixed; width: 100vw",
    layers: {
      roots: ["l1"],
      nodes: [
        {
          type: "element",
          id: "l1",
          tag: "div",
          attributes: {
            class: "card",
            style:
              "padding: 16px; background-color: #102030; color: #f0f0f0; cursor: pointer; width: 100vw; position: fixed",
          },
          children: [
            "l2",
            "l4",
            "l7",
            "l8",
            "l10",
            "l12",
            "l13",
            "l22",
            "l24",
            "l27",
          ],
        },
        {
          type: "element",
          id: "l2",
          tag: "h1",
          attributes: { "data-name": "Title", onclick: "steal()" },
          children: ["l3"],
        },
        { type: "text", id: "l3", text: "Hello <world> & friends" },
        {
          type: "element",
          id: "l4",
          tag: "p",
          attributes: {},
          children: ["l5"],
        },
        {
          type: "element",
          id: "l5",
          tag: "span",
          attributes: { class: "plain" },
          children: ["l6"],
        },
        { type: "text", id: "l6", text: "Plain text" },
        {
          type: "element",
          id: "l7",
          tag: "img",
          attributes: {
            src: "vg-asset:hero-1",
            alt: "Hero",
            onerror: "alert(1)",
          },
          children: [],
        },
        {
          type: "element",
          id: "l8",
          tag: "a",
          attributes: { href: "javascript:alert(1)" },
          children: ["l9"],
        },
        { type: "text", id: "l9", text: "Bad link" },
        {
          type: "element",
          id: "l10",
          tag: "button",
          attributes: { type: "button" },
          children: ["l11"],
        },
        { type: "text", id: "l11", text: "Click me" },
        {
          type: "element",
          id: "l12",
          tag: "input",
          attributes: { type: "text", value: "x", placeholder: "Name" },
          children: [],
        },
        {
          type: "element",
          id: "l13",
          tag: "svg",
          attributes: {
            viewBox: "0 0 24 24",
            xmlns: "http://www.w3.org/2000/svg",
            onload: "alert(1)",
          },
          children: ["l14", "l17", "l18", "l19", "l21"],
        },
        {
          type: "element",
          id: "l14",
          tag: "defs",
          attributes: {},
          children: ["l15"],
        },
        {
          type: "element",
          id: "l15",
          tag: "linearGradient",
          attributes: { id: "vc.l15.grad" },
          children: ["l16"],
        },
        {
          type: "element",
          id: "l16",
          tag: "stop",
          attributes: { offset: "0", "stop-color": "#ff0000" },
          children: [],
        },
        {
          type: "element",
          id: "l17",
          tag: "path",
          attributes: {
            d: "M0 0L24 24Z",
            fill: "url(#vc.l15.grad)",
            stroke: "#111111",
          },
          children: [],
        },
        {
          type: "element",
          id: "l18",
          tag: "use",
          attributes: { href: "#vc.l15.grad" },
          children: [],
        },
        {
          type: "element",
          id: "l19",
          tag: "foreignObject",
          attributes: { width: "10", height: "10" },
          children: ["l20"],
        },
        {
          type: "element",
          id: "l20",
          tag: "div",
          attributes: {},
          children: [],
        },
        {
          type: "element",
          id: "l21",
          tag: "path",
          attributes: {
            d: "M0 0L1 1",
            fill: "url(https://evil.test/x.svg#a)",
          },
          children: [],
        },
        {
          type: "element",
          id: "l22",
          tag: "script",
          attributes: {},
          children: ["l23"],
        },
        {
          type: "text",
          id: "l23",
          text: "window.__canvasPwned = true",
        },
        {
          type: "element",
          id: "l24",
          tag: "custom-box",
          attributes: {},
          children: ["l25"],
        },
        { type: "text", id: "l25", text: "Unwrapped" },
        {
          type: "element",
          id: "l27",
          tag: "span",
          attributes: { class: "themed" },
          children: ["l28"],
        },
        { type: "text", id: "l28", text: "Themed" },
      ],
    },
  };
}

function buildUpdatedFrame(): DesignFrame {
  const frame = buildFrame();
  frame.revision = 2;
  const nodes = frame.layers.nodes;
  const card = nodes.find((node) => node.id === "l1");
  if (card && card.type === "element") {
    card.attributes = {
      class: "card",
      style: "padding: 8px; background-color: #223344; color: #f0f0f0",
    };
    card.children = [
      "l2",
      "l4",
      "l7",
      "l8",
      "l12",
      "l13",
      "l22",
      "l24",
      "l27",
    ];
  }
  const heading = nodes.find((node) => node.id === "l2");
  if (heading && heading.type === "element") {
    heading.attributes = { "data-name": "Title", style: "color: #abcdef" };
  }
  const headingText = nodes.find((node) => node.id === "l3");
  if (headingText && headingText.type === "text") {
    headingText.text = "Updated heading";
  }
  const paragraph = nodes.find((node) => node.id === "l4");
  if (paragraph && paragraph.type === "element") {
    paragraph.children = ["l5", "l30"];
  }
  const image = nodes.find((node) => node.id === "l7");
  if (image && image.type === "element") {
    image.attributes = { src: "vg-asset:missing", alt: "Hero updated" };
  }
  nodes.push(
    {
      type: "element",
      id: "l30",
      tag: "div",
      attributes: { style: "margin-top: 4px" },
      children: ["l31"],
    },
    { type: "text", id: "l31", text: "Added" },
  );
  return frame;
}

interface CanvasFixtureWindow {
  __canvasRenderer: {
    renderer: CanvasRenderer;
    frame: DesignFrame;
    updatedFrame: DesignFrame;
  };
}

const host = document.getElementById("host");
if (!host) throw new Error("missing #host");

const renderer = createCanvasRenderer(host, { resolveAsset });
const frame = buildFrame();
renderer.render(frame);

(window as unknown as CanvasFixtureWindow).__canvasRenderer = {
  renderer,
  frame,
  updatedFrame: buildUpdatedFrame(),
};
