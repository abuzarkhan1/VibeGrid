// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import type { TsCodeAction, TsInlayHint, TsLocation, TsSignatureHelp } from "./typescript/tsService";
import {
  actionItems,
  hintDecorations,
  inlayHintText,
  referenceItems,
  renderSignature,
  signatureTooltip,
} from "./typescript/tsEditorPresentation";

const HELP: TsSignatureHelp = {
  activeSignature: 0,
  activeParameter: 1,
  signatures: [
    {
      label: "greet(name: string, count: number): void",
      documentation: "Says hello.",
      parameters: [
        { label: "name: string", documentation: "" },
        { label: "count: number", documentation: "" },
      ],
    },
  ],
};

describe("renderSignature", () => {
  it("shows the label, documentation and the active parameter", () => {
    const dom = renderSignature(HELP);

    expect(dom.textContent).toContain("greet(name: string, count: number): void");
    expect(dom.textContent).toContain("Says hello.");
    const active = dom.querySelector(".cm-ts-signature-active");
    expect(active?.textContent).toBe("count: number");
  });

  it("renders the tooltip above the cursor without HTML from the service", () => {
    const tooltip = signatureTooltip(
      {
        ...HELP,
        signatures: [{ ...HELP.signatures[0]!, label: "<script>x</script>" }],
      },
      4,
    );

    expect(tooltip.pos).toBe(4);
    expect(tooltip.above).toBe(true);
    const dom = tooltip.create({} as never).dom;
    expect(dom.querySelector("script")).toBeNull();
    expect(dom.textContent).toContain("<script>x</script>");
  });
});

describe("inlay hints", () => {
  const hints: TsInlayHint[] = [
    {
      offset: 4,
      text: "name:",
      kind: "parameter",
      whitespaceBefore: false,
      whitespaceAfter: true,
    },
    {
      offset: 9,
      text: ": void",
      kind: "type",
      whitespaceBefore: true,
      whitespaceAfter: false,
    },
  ];

  it("keeps the trailing space a parameter hint asks for", () => {
    expect(inlayHintText(hints[0]!)).toBe("name: ");
    expect(inlayHintText(hints[1]!)).toBe(": void");
  });

  it("places one decoration per hint and drops out-of-range offsets", () => {
    const decorations = hintDecorations(
      [...hints, { ...hints[0]!, offset: 90 }],
      12,
    );

    const positions: number[] = [];
    decorations.between(0, 12, (from) => {
      positions.push(from);
    });
    expect(positions).toEqual([4, 9]);
  });
});

describe("editor menus", () => {
  const location: TsLocation = {
    path: "/repo/src/b.ts",
    from: 16,
    to: 22,
    line: 1,
    column: 17,
  };

  it("labels a reference with its file and position and navigates on run", () => {
    const navigate = vi.fn();
    const items = referenceItems([location, { ...location, line: 3 }], navigate);

    expect(items.map((item) => item.label)).toEqual([
      "/repo/src/b.ts:1:17",
      "/repo/src/b.ts:3:17",
    ]);
    items[1]!.run?.();
    expect(navigate).toHaveBeenCalledWith({ ...location, line: 3 });
  });

  it("says so when there are no references", () => {
    expect(referenceItems([], vi.fn())).toEqual([
      { label: "No references found." },
    ]);
  });

  it("names the empty result the caller asked for", () => {
    expect(referenceItems([], vi.fn(), "No definition found.")).toEqual([
      { label: "No definition found." },
    ]);
  });

  it("runs a quick fix with the edits it carries", () => {
    const apply = vi.fn();
    const action: TsCodeAction = {
      title: "Change spelling to 'name'",
      kind: "quickfix",
      edits: [
        {
          path: "/repo/src/a.ts",
          edits: [{ from: 37, to: 40, text: "name" }],
        },
      ],
    };

    const items = actionItems([action], apply);

    expect(items.map((item) => item.label)).toEqual([
      "Change spelling to 'name'",
    ]);
    items[0]!.run?.();
    expect(apply).toHaveBeenCalledWith(action.edits);
  });

  it("says so when there are no actions", () => {
    expect(actionItems([], vi.fn())).toEqual([
      { label: "No quick fixes here." },
    ]);
  });
});
