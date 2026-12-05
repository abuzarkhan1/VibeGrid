import { describe, expect, it } from "vitest";
import {
  INLINE_VISUAL_MAX_BLOCKS,
  parseInlineVisualSpec,
} from "./inlineVisualSpec";
import { compileInlineVisualFormula } from "./inlineVisualFormula";

const VALID = JSON.stringify({
  blocks: [
    { type: "stats", items: [{ label: "Latency", value: "120ms", trend: "down" }] },
    {
      type: "bar-chart",
      unit: "ms",
      items: [
        { label: "Before", value: 180, baseline: 240 },
        { label: "After", value: 120, highlight: true },
      ],
    },
  ],
});

describe("inlineVisualSpec", () => {
  it("parses a valid multi-block spec", () => {
    const parsed = parseInlineVisualSpec(VALID);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.blocks).toHaveLength(2);
  });

  it("rejects broken JSON and non-object payloads", () => {
    expect(parseInlineVisualSpec("{").ok).toBe(false);
    expect(parseInlineVisualSpec("[1,2]").ok).toBe(false);
    expect(parseInlineVisualSpec('{"nope":1}').ok).toBe(false);
    expect(parseInlineVisualSpec('{"blocks":[]}').ok).toBe(false);
  });

  it("enforces the block count cap", () => {
    const blocks = Array.from(
      { length: INLINE_VISUAL_MAX_BLOCKS + 1 },
      () => ({ type: "callout", text: "hi" }),
    );
    const parsed = parseInlineVisualSpec(JSON.stringify({ blocks }));
    expect(parsed.ok).toBe(false);
  });

  it("rejects unknown block types and bad fields", () => {
    expect(
      parseInlineVisualSpec(JSON.stringify({ blocks: [{ type: "iframe" }] })).ok,
    ).toBe(false);
    expect(
      parseInlineVisualSpec(
        JSON.stringify({ blocks: [{ type: "stats", items: [] }] }),
      ).ok,
    ).toBe(false);
    expect(
      parseInlineVisualSpec(
        JSON.stringify({
          blocks: [{ type: "stats", items: [{ label: "x", value: 12 }] }],
        }),
      ).ok,
    ).toBe(false);
  });

  it("validates tables: width match, formats, highlight row", () => {
    const good = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "table",
            columns: [
              { label: "Name" },
              { label: "Rate", format: "percent" },
            ],
            rows: [
              ["fast", 0.25],
              ["slow", 0.5],
            ],
            highlightRow: 1,
          },
        ],
      }),
    );
    expect(good.ok).toBe(true);
    const ragged = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "table",
            columns: [{ label: "Name" }],
            rows: [["a", "b"]],
          },
        ],
      }),
    );
    expect(ragged.ok).toBe(false);
  });

  it("validates line charts: label/value alignment", () => {
    const good = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "line-chart",
            labels: ["Mon", "Tue", "Wed"],
            series: [{ name: "p95", values: [10, null, 14] }],
          },
        ],
      }),
    );
    expect(good.ok).toBe(true);
    const misaligned = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "line-chart",
            labels: ["Mon", "Tue"],
            series: [{ name: "p95", values: [10, 12, 14] }],
          },
        ],
      }),
    );
    expect(misaligned.ok).toBe(false);
  });

  it("validates calculator ids and output/input collisions", () => {
    const good = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "calculator",
            inputs: [{ id: "price", label: "Price", value: 10 }],
            outputs: [{ label: "Double", formula: "price * 2", emphasis: true }],
          },
        ],
      }),
    );
    expect(good.ok).toBe(true);
    const collision = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "calculator",
            inputs: [{ id: "price", label: "Price", value: 10 }],
            outputs: [
              { id: "price", label: "Double", formula: "price * 2" },
            ],
          },
        ],
      }),
    );
    expect(collision.ok).toBe(false);
    expect(
      parseInlineVisualSpec(
        JSON.stringify({
          blocks: [
            {
              type: "calculator",
              inputs: [{ id: "1bad", label: "Price", value: 10 }],
              outputs: [{ label: "X", formula: "1" }],
            },
          ],
        }),
      ).ok,
    ).toBe(false);
  });

  it("holds tabs one level deep with leaf blocks only", () => {
    const good = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "tabs",
            tabs: [
              { label: "A", blocks: [{ type: "callout", text: "one" }] },
              { label: "B", blocks: [{ type: "callout", text: "two" }] },
            ],
          },
        ],
      }),
    );
    expect(good.ok).toBe(true);
    const nested = parseInlineVisualSpec(
      JSON.stringify({
        blocks: [
          {
            type: "tabs",
            tabs: [
              {
                label: "A",
                blocks: [
                  {
                    type: "tabs",
                    tabs: [
                      { label: "X", blocks: [{ type: "callout", text: "x" }] },
                      { label: "Y", blocks: [{ type: "callout", text: "y" }] },
                    ],
                  },
                ],
              },
              { label: "B", blocks: [{ type: "callout", text: "two" }] },
            ],
          },
        ],
      }),
    );
    expect(nested.ok).toBe(false);
  });

  it("caps oversized specs before parsing", () => {
    const big = `{"blocks":[{"type":"markdown","text":"${"x".repeat(70_000)}"}]}`;
    expect(parseInlineVisualSpec(big).ok).toBe(false);
  });
});

describe("inlineVisualFormula", () => {
  it("evaluates arithmetic with functions and precedence", () => {
    const compiled = compileInlineVisualFormula(
      "round(price * qty / 100, 2) + max(fee, 1)",
      new Set(["price", "qty", "fee"]),
    );
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      expect(
        compiled.formula.evaluate({ price: 25, qty: 4, fee: 0.5 }),
      ).toBe(2);
    }
  });

  it("reports unknown inputs and bad syntax without throwing", () => {
    expect(compileInlineVisualFormula("nope + 1", new Set()).ok).toBe(false);
    expect(compileInlineVisualFormula("1 +", new Set(["x"])).ok).toBe(false);
    expect(compileInlineVisualFormula("sqrt(-4)", new Set()).ok).toBe(true);
    const compiled = compileInlineVisualFormula("sqrt(-4)", new Set());
    if (compiled.ok) expect(compiled.formula.evaluate({})).toBeNaN();
  });
});
