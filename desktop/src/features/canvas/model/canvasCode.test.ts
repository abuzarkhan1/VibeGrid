import { describe, expect, it } from "vitest";
import {
  componentName,
  exportCanvasCode,
  normalizeCanvasCodeFormat,
  tailwindClass,
  tokensCss,
} from "./canvasCode";
import type {
  CanvasVariable,
  DesignFrame,
  DesignLayerTree,
} from "./types";

function frameFrom(tree: DesignLayerTree, title = "Hero card"): DesignFrame {
  return {
    id: "f1",
    title,
    x: 0,
    y: 0,
    width: 320,
    height: 200,
    revision: 1,
    layers: tree,
  };
}

function richFrame(): DesignFrame {
  const tree: DesignLayerTree = {
    roots: ["card"],
    nodes: [
      {
        type: "element",
        id: "card",
        tag: "div",
        attributes: {
          class: "card",
          "data-name": "Hero",
          style:
            "display: flex; padding: 16px; background-color: #102030; --vc-brand: #ff0000",
        },
        children: ["h1", "img", "button", "input"],
      },
      { type: "element", id: "h1", tag: "h1", attributes: {}, children: ["h1-text"] },
      { type: "text", id: "h1-text", text: "Hello <world> & friends" },
      {
        type: "element",
        id: "img",
        tag: "img",
        attributes: { src: "vg-asset:hero-1", alt: 'A "hero"' },
        children: [],
      },
      { type: "element", id: "button", tag: "button", attributes: { disabled: "true" }, children: ["btn-text"] },
      { type: "text", id: "btn-text", text: "Go" },
      {
        type: "element",
        id: "input",
        tag: "input",
        attributes: { type: "text", value: "x", placeholder: "Name" },
        children: [],
      },
    ],
  };
  return frameFrom(tree);
}

describe("componentName", () => {
  it("pascal-cases titles and guards digits/empty", () => {
    expect(componentName("Hero card")).toBe("HeroCard");
    expect(componentName("pricing-table_v2")).toBe("PricingTableV2");
    expect(componentName("3d model")).toBe("Design3dModel");
    expect(componentName("   ")).toBe("Design");
  });
});

describe("exportCanvasCode", () => {
  it("exports React inline components matching the Rust exporter", () => {
    const code = exportCanvasCode(richFrame(), "react_inline");
    expect(code.startsWith("export default function HeroCard() {\n  return (\n")).toBe(true);
    expect(code).toContain('<div className="card" data-name="Hero"');
    expect(code).toContain('display: "flex"');
    expect(code).toContain('padding: "16px"');
    expect(code).toContain('backgroundColor: "#102030"');
    expect(code).toContain('"--vc-brand": "#ff0000"');
    expect(code).toContain('<h1>{"Hello <world> & friends"}</h1>');
    expect(code).toContain('<img alt={"A \\"hero\\""} src="vg-asset:hero-1" />');
    expect(code).toContain("<button disabled>Go</button>");
    expect(code).toContain('<input placeholder="Name" type="text" defaultValue="x" />');
    expect(code.endsWith("  );\n}\n")).toBe(true);
  });

  it("converts known declarations to Tailwind and keeps the rest inline", () => {
    const tree: DesignLayerTree = {
      roots: ["card"],
      nodes: [
        {
          type: "element",
          id: "card",
          tag: "div",
          attributes: {
            class: "card",
            style:
              "display: flex; flex-direction: column; gap: 8px; padding: 16px; background-color: #102030; border-radius: 12px; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); font-weight: 600; width: 100%",
          },
          children: ["span"],
        },
        { type: "element", id: "span", tag: "span", attributes: {}, children: ["t"] },
        { type: "text", id: "t", text: "Hi" },
      ],
    };
    const frame = frameFrom(tree);
    const code = exportCanvasCode(frame, "tailwind");
    expect(code).toContain(
      'className="card flex flex-col gap-[8px] p-[16px] bg-[#102030] rounded-[12px] font-semibold w-[100%]"',
    );
    expect(code).toContain('style={{ boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)" }}');
  });

  it("camel-cases SVG attributes and supports subtree roots", () => {
    const tree: DesignLayerTree = {
      roots: ["wrap"],
      nodes: [
        { type: "element", id: "wrap", tag: "div", attributes: {}, children: ["svg"] },
        {
          type: "element",
          id: "svg",
          tag: "svg",
          attributes: { viewBox: "0 0 10 10" },
          children: ["path"],
        },
        {
          type: "element",
          id: "path",
          tag: "path",
          attributes: { d: "M0 0L10 10Z", "stroke-width": "2", "fill-rule": "evenodd" },
          children: [],
        },
      ],
    };
    const code = exportCanvasCode(frameFrom(tree), "react_inline", "wrap");
    expect(code).toContain('<svg viewBox="0 0 10 10">');
    expect(code).toContain('<path d="M0 0L10 10Z"');
    expect(code).toContain('strokeWidth="2"');
    expect(code).toContain('fillRule="evenodd"');
  });

  it("wraps multiple roots in a fragment and handles empty frames", () => {
    const tree: DesignLayerTree = {
      roots: ["a", "b"],
      nodes: [
        { type: "element", id: "a", tag: "div", attributes: {}, children: [] },
        { type: "element", id: "b", tag: "span", attributes: {}, children: ["t"] },
        { type: "text", id: "t", text: "Two" },
      ],
    };
    const code = exportCanvasCode(frameFrom(tree), "react_inline");
    expect(code).toContain("    <>\n      <div></div>\n      <span>Two</span>\n    </>");

    const empty = exportCanvasCode(frameFrom({ roots: [], nodes: [] }), "react_inline");
    expect(empty).toContain("    null");
    expect(() => exportCanvasCode(frameFrom({ roots: [], nodes: [] }), "react_inline", "missing")).toThrow(
      "Layer missing not found",
    );
  });

  it("normalizes wire format names", () => {
    expect(normalizeCanvasCodeFormat("react")).toBe("react_inline");
    expect(normalizeCanvasCodeFormat("react-inline")).toBe("react_inline");
    expect(normalizeCanvasCodeFormat("tailwind")).toBe("tailwind");
    expect(normalizeCanvasCodeFormat("vue")).toBeNull();
  });
});

describe("design tokens in code export", () => {
  const variables: CanvasVariable[] = [
    { id: "var-1", name: "color-surface", kind: "color", value: "#102030" },
    { id: "var-2", name: "space-md", kind: "space", value: "16px" },
    { id: "var-3", name: "space-sm", kind: "space", value: "8px" },
  ];

  function tokenFrame(): DesignFrame {
    const tree: DesignLayerTree = {
      roots: ["card"],
      nodes: [
        {
          type: "element",
          id: "card",
          tag: "div",
          attributes: {
            style:
              "background-color: #102030; padding: 16px; gap: 8px; color: #ffffff",
          },
          children: [],
        },
      ],
    };
    return frameFrom(tree, "Token card");
  }

  it("emits a :root block and replaces matching literals in React inline", () => {
    const code = exportCanvasCode(tokenFrame(), "react_inline", null, variables);
    expect(tokensCss(variables)).toBe(
      ":root {\n  --color-surface: #102030;\n  --space-md: 16px;\n  --space-sm: 8px;\n}\n",
    );
    expect(tokensCss([])).toBe("");
    expect(
      code.startsWith(
        "/*\nDesign tokens (add to your global CSS):\n:root {\n  --color-surface: #102030;",
      ),
    ).toBe(true);
    expect(code).toContain('backgroundColor: "var(--color-surface)"');
    expect(code).toContain('padding: "var(--space-md)"');
    expect(code).toContain('gap: "var(--space-sm)"');
    expect(code).toContain('color: "#ffffff"');
  });

  it("uses var() inside Tailwind arbitrary classes", () => {
    const code = exportCanvasCode(tokenFrame(), "tailwind", null, variables);
    expect(code).toContain("bg-[var(--color-surface)]");
    expect(code).toContain("p-[var(--space-md)]");
    expect(code).toContain("gap-[var(--space-sm)]");
    expect(code).toContain("text-[#ffffff]");
  });

  it("matches values case-insensitively and leaves code untouched without tokens", () => {
    const frame = tokenFrame();
    const withTokens = exportCanvasCode(
      frame,
      "react_inline",
      null,
      [{ id: "v", name: "surface", kind: "color", value: "#102030" }],
    );
    expect(withTokens).toContain('backgroundColor: "var(--surface)"');

    const upper = exportCanvasCode(
      frameFrom({
        roots: ["box"],
        nodes: [
          {
            type: "element",
            id: "box",
            tag: "div",
            attributes: { style: "background-color: #AABBCC" },
            children: [],
          },
        ],
      }),
      "react_inline",
      null,
      [{ id: "v", name: "brand", kind: "color", value: "#aabbcc" }],
    );
    expect(upper).toContain('backgroundColor: "var(--brand)"');

    const plain = exportCanvasCode(frame, "react_inline");
    expect(plain).not.toContain("Design tokens");
    expect(exportCanvasCode(frame, "react_inline", null, [])).toBe(plain);
  });
});

describe("tailwindClass", () => {
  it("maps common declarations and rejects unsafe values", () => {
    expect(tailwindClass("display", "flex")).toBe("flex");
    expect(tailwindClass("display", "none")).toBe("hidden");
    expect(tailwindClass("padding", "8px 12px")).toBe("p-[8px_12px]");
    expect(tailwindClass("font-weight", "700")).toBe("font-bold");
    expect(tailwindClass("width", "calc(100% - 8px)")).toBe("w-[calc(100%_-_8px)]");
    expect(tailwindClass("color", "#ff0000")).toBe("text-[#ff0000]");
    expect(tailwindClass("content", "url(x)")).toBeNull();
    expect(tailwindClass("color", 'red; background: blue')).toBeNull();
  });
});
