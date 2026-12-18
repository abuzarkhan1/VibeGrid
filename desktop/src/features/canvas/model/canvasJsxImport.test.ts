import { describe, expect, it } from "vitest";
import {
  CanvasJsxImportError,
  convertJsxToHtml,
  tailwindDeclarations,
} from "./canvasJsxImport";
import { tailwindClass } from "./canvasCode";

function styleOf(html: string): string {
  const match = /style="([^"]*)"/.exec(html);
  return match ? match[1] : "";
}

describe("convertJsxToHtml", () => {
  it("extracts the returned element from a component and converts className and style objects", () => {
    const result = convertJsxToHtml(`
      import React from "react";

      export default function Hero() {
        return (
          <section className="hero p-[24px] bg-[#102030]">
            <h1 style={{ fontSize: 32, fontWeight: 700, lineHeight: 1.2 }}>
              Hello
            </h1>
            <p className="text-[14px] text-[#ffffff]">Body copy</p>
          </section>
        );
      }
    `);
    expect(result.html).toContain('<section class="hero" style="padding: 24px; background-color: #102030">');
    expect(result.html).toContain(
      '<h1 style="font-size: 32px; font-weight: 700; line-height: 1.2">Hello</h1>',
    );
    expect(result.html).toContain(
      '<p style="font-size: 14px; color: #ffffff">Body copy</p>',
    );
    expect(result.warnings).toEqual(["Unmapped classes kept as-is (hero)"]);
  });

  it("converts JSX attribute aliases, boolean props, events and self-closing tags", () => {
    const result = convertJsxToHtml(`
      <form className="flex flex-col gap-2" onSubmit={handleSubmit}>
        <label htmlFor="email" className="text-sm font-semibold">Email</label>
        <input id="email" type="email" required tabIndex={0} defaultValue="a@b.c" readOnly={false} />
        <button type="submit" disabled onClick={() => save()}>Send</button>
        <br />
      </form>
    `);
    expect(result.html).toContain(
      '<form style="display: flex; flex-direction: column; gap: 0.5rem">',
    );
    expect(result.html).toContain(
      '<label for="email" style="font-size: 0.875rem; line-height: 1.25rem; font-weight: 600">Email</label>',
    );
    expect(result.html).toContain(
      '<input id="email" type="email" required tabindex="0" value="a@b.c">',
    );
    expect(result.html).toContain('<button type="submit" disabled>Send</button>');
    expect(result.html).toContain("<br>");
    expect(result.warnings).toContain(
      "Event handlers were dropped (onClick, onSubmit)",
    );
  });

  it("handles fragments, comments and static expressions", () => {
    const result = convertJsxToHtml(`
      <>
        {/* a comment */}
        <div className="rounded-lg p-4">
          {"Static text"} {42}
        </div>
        <span>{items.map((item) => item.name)}</span>
      </>
    `);
    expect(result.html).toContain(
      '<div style="border-radius: 0.5rem; padding: 1rem">Static text 42</div>',
    );
    expect(result.html).toContain("<span></span>");
    expect(result.warnings).toContain("1 dynamic expression was dropped");
  });

  it("preserves SVG attributes and hyphenates React-only SVG spellings", () => {
    const result = convertJsxToHtml(`
      <svg viewBox="0 0 100 100" width="100" height="100">
        <path d="M0 0 L10 10" strokeWidth={2} strokeLinecap="round" fillRule="evenodd" fill="#e11d48" />
        <circle cx="50" cy="50" r="20" />
      </svg>
    `);
    expect(result.html).toContain(
      '<svg viewBox="0 0 100 100" width="100" height="100">',
    );
    expect(result.html).toContain(
      '<path d="M0 0 L10 10" stroke-width="2" stroke-linecap="round" fill-rule="evenodd" fill="#e11d48" />',
    );
    expect(result.html).toContain('<circle cx="50" cy="50" r="20" />');
  });

  it("unwraps custom components and reports dropped spreads and dynamic values", () => {
    const result = convertJsxToHtml(`
      const Card = () => <div className="p-4"><CardTitle {...props} />{title}</div>;
      export default Card;
    `);
    expect(result.html).toContain('<div style="padding: 1rem"></div>');
    expect(result.warnings).toContain(
      "Component wrappers were removed (CardTitle)",
    );
    expect(result.warnings).toContain("1 spread attribute was dropped");
    expect(result.warnings).toContain("1 dynamic expression was dropped");
  });

  it("keeps custom class names and inline style strings", () => {
    const result = convertJsxToHtml(
      `<div className="card shadow" style="border: 1px solid red; padding: 8px">Hi</div>`,
    );
    expect(result.html).toBe(
      '<div class="card shadow" style="border: 1px solid red; padding: 8px">Hi</div>',
    );
    expect(result.warnings).toEqual([
      "Unmapped classes kept as-is (card, shadow)",
    ]);
    const withCss = convertJsxToHtml(
      `<div className="card shadow">Hi</div>`,
      ".card { padding: 12px; }",
    );
    expect(withCss.warnings).toEqual([
      "Unmapped classes kept as-is (shadow)",
    ]);
  });

  it("escapes text and attribute values", () => {
    const result = convertJsxToHtml(
      `<div title={"a & b < c"} data-note="x &amp; y">1 &lt; 2 &amp; 3</div>`,
    );
    expect(result.html).toBe(
      '<div title="a &amp; b &lt; c" data-note="x &amp; y">1 &lt; 2 &amp; 3</div>',
    );
  });

  it("rejects empty or malformed input", () => {
    expect(() => convertJsxToHtml("   ")).toThrow(CanvasJsxImportError);
    expect(() => convertJsxToHtml("const x = 1;")).toThrow(CanvasJsxImportError);
    expect(() => convertJsxToHtml("<div><span></div>")).toThrow(
      /Expected closing tag/,
    );
    expect(() => convertJsxToHtml("<div")).toThrow(/Unterminated/);
  });
});

describe("tailwindDeclarations", () => {
  it("inverts the utilities emitted by exportCanvasCode", () => {
    const cases: Array<[string, string]> = [
      ["display", "flex"],
      ["position", "absolute"],
      ["flex-direction", "column"],
      ["flex-wrap", "wrap"],
      ["align-items", "center"],
      ["justify-content", "space-between"],
      ["flex-grow", "1"],
      ["flex-shrink", "0"],
      ["flex-basis", "50%"],
      ["gap", "12px"],
      ["row-gap", "8px"],
      ["column-gap", "4px"],
      ["padding", "24px"],
      ["padding-top", "6px"],
      ["padding-right", "6px"],
      ["padding-bottom", "6px"],
      ["padding-left", "6px"],
      ["padding-inline", "10px"],
      ["padding-block", "10px"],
      ["margin", "4px"],
      ["margin-top", "8px"],
      ["margin-right", "8px"],
      ["margin-bottom", "8px"],
      ["margin-left", "8px"],
      ["margin-inline", "12px"],
      ["margin-block", "12px"],
      ["width", "320px"],
      ["height", "40px"],
      ["min-width", "100px"],
      ["max-width", "600px"],
      ["min-height", "50px"],
      ["max-height", "200px"],
      ["font-size", "16px"],
      ["font-weight", "600"],
      ["font-weight", "400"],
      ["line-height", "1.5"],
      ["letter-spacing", "0.02em"],
      ["text-align", "center"],
      ["text-decoration", "underline"],
      ["text-transform", "uppercase"],
      ["font-style", "italic"],
      ["color", "#102030"],
      ["background-color", "#ff0000"],
      ["border-radius", "12px"],
      ["border-top-left-radius", "4px"],
      ["border-width", "1px"],
      ["border-color", "#333333"],
      ["border-style", "dashed"],
      ["opacity", "0.5"],
      ["overflow", "hidden"],
      ["overflow-x", "auto"],
      ["object-fit", "cover"],
      ["white-space", "nowrap"],
      ["box-sizing", "border-box"],
      ["z-index", "10"],
      ["top", "4px"],
      ["left", "0px"],
    ];
    for (const [property, value] of cases) {
      const cls = tailwindClass(property, value);
      expect(cls, `${property}: ${value}`).not.toBeNull();
      const declarations = tailwindDeclarations(cls as string);
      expect(declarations, cls as string).not.toBeNull();
      const map = new Map(declarations as Array<[string, string]>);
      if (property === "padding-inline") {
        expect(map.get("padding-left")).toBe(value);
        expect(map.get("padding-right")).toBe(value);
      } else if (property === "padding-block") {
        expect(map.get("padding-top")).toBe(value);
        expect(map.get("padding-bottom")).toBe(value);
      } else if (property === "margin-inline") {
        expect(map.get("margin-left")).toBe(value);
        expect(map.get("margin-right")).toBe(value);
      } else if (property === "margin-block") {
        expect(map.get("margin-top")).toBe(value);
        expect(map.get("margin-bottom")).toBe(value);
      } else {
        expect(map.get(property), `${cls} → ${property}`).toBe(value);
      }
    }
  });

  it("expands common Tailwind scale utilities", () => {
    expect(tailwindDeclarations("p-4")).toEqual([["padding", "1rem"]]);
    expect(tailwindDeclarations("px-6")).toEqual([
      ["padding-left", "1.5rem"],
      ["padding-right", "1.5rem"],
    ]);
    expect(tailwindDeclarations("-mt-2")).toEqual([
      ["margin-top", "calc(0.5rem * -1)"],
    ]);
    expect(tailwindDeclarations("w-1/2")).toEqual([["width", "50%"]]);
    expect(tailwindDeclarations("w-full")).toEqual([["width", "100%"]]);
    expect(tailwindDeclarations("min-h-screen")).toEqual([
      ["min-height", "100vh"],
    ]);
    expect(tailwindDeclarations("mx-auto")).toEqual([
      ["margin-left", "auto"],
      ["margin-right", "auto"],
    ]);
    expect(tailwindDeclarations("rounded-full")).toEqual([
      ["border-radius", "9999px"],
    ]);
    expect(tailwindDeclarations("rounded")).toEqual([
      ["border-radius", "0.25rem"],
    ]);
    expect(tailwindDeclarations("border")).toEqual([["border-width", "1px"]]);
    expect(tailwindDeclarations("border-2")).toEqual([["border-width", "2px"]]);
    expect(tailwindDeclarations("grid-cols-3")).toEqual([
      ["grid-template-columns", "repeat(3, minmax(0, 1fr))"],
    ]);
    expect(tailwindDeclarations("bg-[rgba(0,0,0,0.5)]")).toEqual([
      ["background-color", "rgba(0,0,0,0.5)"],
    ]);
    expect(tailwindDeclarations("shadow-[0_4px_12px_rgba(0,0,0,0.2)]")).toEqual([
      ["box-shadow", "0 4px 12px rgba(0,0,0,0.2)"],
    ]);
  });

  it("returns null for unknown utilities and missing scale values", () => {
    expect(tailwindDeclarations("hero")).toBeNull();
    expect(tailwindDeclarations("max-w-xl")).toBeNull();
    expect(tailwindDeclarations("bg-slate-900")).toBeNull();
    expect(tailwindDeclarations("hover:bg-white")).toBeNull();
  });
});
