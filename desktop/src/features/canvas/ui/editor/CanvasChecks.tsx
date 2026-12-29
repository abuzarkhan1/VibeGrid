import { useState } from "react";
import type { DesignFrame } from "../../model/types";
import { captureCanvasQaFrame } from "../../export/canvasQaSnapshot";
import { canvasAssetUrl } from "../../model/canvasApi";
import { reflow, styleNode } from "../../model/canvasStudio";
import { parseInlineStyle } from "../../model/canvasGestures";

export type Finding = {
  id: string;
  label: string;
  width: number;
  fix?: Record<string, string>;
};
export async function checkSizes(frame: DesignFrame, sizes: number[]) {
  const results: Finding[] = [];
  for (const width of new Set([frame.width, ...sizes])) {
    const test =
      width === frame.width ? frame : reflow(frame, width, frame.height);
    const snapshot = await captureCanvasQaFrame(test, {
      resolveAsset: canvasAssetUrl,
      includeAxe: false,
    });
    for (const l of snapshot.layers) {
      const { x, y, width: w, height: h } = l.rect;
      if (!w || !h) continue;
      if (
        l.clipped ||
        x < -1 ||
        x + w > width + 1 ||
        y < -1 ||
        y + h > test.height + 1
      )
        results.push({ id: l.id, label: "Clipping or overflow", width });
      if (
        ["button", "a", "input", "select", "textarea"].includes(l.tag) ||
        l.role === "button"
      ) {
        if ((w < 24 || h < 24) && !l.disabled)
          results.push({
            id: l.id,
            label: "Small target",
            width,
            fix: { "min-width": "24px", "min-height": "24px" },
          });
        if (!l.disabled && l.tabIndex !== undefined && l.tabIndex < 0)
          results.push({ id: l.id, label: "Outside the tab order", width });
      }
    }
  }
  const seen = new Map<string, string>();
  for (const n of frame.layers.nodes)
    if (n.type === "element") {
      const css = parseInlineStyle(n.attributes?.style);
      for (const prop of ["gap", "padding", "font-size"]) {
        const value = css[prop];
        if (!/^\d+px$/.test(value ?? "")) continue;
        const px = parseFloat(value);
        if (prop === "font-size" ? px < 12 : px > 4 && px % 4 !== 0)
          results.push({
            id: n.id,
            label: prop + " · " + value,
            width: frame.width,
            fix: {
              [prop]:
                (prop === "font-size" ? 12 : Math.round(px / 4) * 4) + "px",
            },
          });
      }
      if (n.children?.length && n.attributes?.style) {
        const signature = n.tag + n.attributes.style;
        const previous = seen.get(signature);
        if (previous)
          results.push({
            id: n.id,
            label: "Repeated component style · " + previous,
            width: frame.width,
          });
        else seen.set(signature, n.attributes["data-name"] || n.tag);
      }
    }
  return results;
}
export function CanvasChecks({
  frame,
  sizes,
  show,
  apply,
  ask,
  disabled,
}: {
  frame: DesignFrame;
  sizes: number[];
  show: (f: DesignFrame, id: string) => void;
  apply: (label: string, frames: DesignFrame[]) => Promise<void>;
  ask: (s: string) => void;
  disabled: boolean;
}) {
  const [list, set] = useState<Finding[]>(),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  return (
    <>
      <div className="vg-row">
        <button
          disabled={busy}
          onClick={async () => {
            wait(true);
            fail("");
            try {
              set(await checkSizes(frame, sizes));
            } catch (e) {
              fail(String(e));
            } finally {
              wait(false);
            }
          }}
        >
          {busy ? "Checking layouts…" : "Check breakpoints"}
        </button>
        {list && (
          <small role="status">
            {list.length} findings ·{" "}
            {[...new Set([frame.width, ...sizes])].join(", ")} px
          </small>
        )}
        {!!list?.length && (
          <button
            disabled={disabled}
            onClick={() =>
              ask(
                "Inspect these findings at their viewport widths. Verify against screenshot and keyboard navigation, fix confirmed issues with separate edits, then check again. " +
                  JSON.stringify(list.slice(0, 32)),
              )
            }
          >
            Review with AI
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {list?.map((f, i) => (
        <div className="vg-row" key={i}>
          <button className="flex-1" onClick={() => show(frame, f.id)}>
            {f.width}px · {f.label}
          </button>
          {f.fix && (
            <button
              disabled={disabled}
              onClick={() =>
                void apply("Adjust " + f.label, [
                  {
                    ...frame,
                    layers: {
                      ...frame.layers,
                      nodes: frame.layers.nodes.map((n) =>
                        n.id === f.id ? styleNode(n, f.fix!) : n,
                      ),
                    },
                  },
                ]).catch((e) => fail(String(e)))
              }
            >
              Apply fix
            </button>
          )}
        </div>
      ))}
    </>
  );
}
