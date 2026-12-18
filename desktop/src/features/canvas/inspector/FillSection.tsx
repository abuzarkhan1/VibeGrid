// Fill stack for the inspector: a base solid color plus layered background
// images (linear/radial gradients and images), each editable in place.
// Layers are stored in CSS `background-image` order (first is on top).

import { useState } from "react";
import { ColorField } from "./inspectorFields";
import type { AggregatedValue } from "./inspectorValues";

export type FillInterpolation = "srgb" | "oklab" | "oklch";

export type FillLayer =
  | {
      kind: "linear";
      angle: string;
      from: string;
      to: string;
      interpolation?: FillInterpolation;
    }
  | { kind: "radial"; from: string; to: string; interpolation?: FillInterpolation }
  | { kind: "image"; url: string }
  | { kind: "raw"; css: string };

const INTERPOLATION_OPTIONS: ReadonlyArray<{ value: FillInterpolation; label: string }> = [
  { value: "srgb", label: "sRGB" },
  { value: "oklab", label: "OKLab" },
  { value: "oklch", label: "OKLCH" },
];

/** Splits a leading `in <space>` interpolation token off a gradient's first argument. */
function splitInterpolation(arg: string): {
  interpolation?: FillInterpolation;
  rest: string;
} {
  const match = /^\s*in\s+(oklab|oklch|srgb)\b\s*(.*)$/i.exec(arg);
  if (!match) return { rest: arg };
  return {
    interpolation: match[1].toLowerCase() as FillInterpolation,
    rest: match[2] ?? "",
  };
}

function interpolationPrefix(interpolation: FillInterpolation | undefined): string {
  return interpolation && interpolation !== "srgb" ? `in ${interpolation} ` : "";
}

const COLOR_TOKEN =
  /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)|[a-zA-Z]+/g;

function splitTopLevel(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  let quote: string | null = null;
  for (const char of value) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function extractColors(body: string): string[] {
  return body.match(COLOR_TOKEN) ?? [];
}

/** Parses a CSS `background-image` value into editable fill layers. */
export function parseFillLayers(value: string | null | undefined): FillLayer[] {
  if (!value) return [];
  const trimmed = value.trim();
  if (!trimmed || trimmed === "none") return [];
  return splitTopLevel(trimmed)
    .map((layer): FillLayer | null => {
      const lower = layer.toLowerCase();
      if (lower.startsWith("linear-gradient(") && layer.endsWith(")")) {
        const args = splitTopLevel(layer.slice("linear-gradient(".length, -1));
        let angle = "180";
        let colorArgs = args;
        if (args.length > 0) {
          const { interpolation, rest } = splitInterpolation(args[0]);
          const trimmedRest = rest.trim();
          if (interpolation) {
            colorArgs = trimmedRest ? [trimmedRest, ...args.slice(1)] : args.slice(1);
          }
          if (/^-?\d+(\.\d+)?(deg|rad|turn|grad)$/.test(trimmedRest)) {
            angle = trimmedRest.replace(/deg$/, "");
            colorArgs = colorArgs.slice(1);
          }
          const colors = colorArgs.flatMap((arg) => extractColors(arg));
          return {
            kind: "linear",
            angle,
            from: colors[0] ?? "#000000",
            to: colors[colors.length - 1] ?? "#ffffff",
            ...(interpolation ? { interpolation } : {}),
          };
        }
        const colors = colorArgs.flatMap((arg) => extractColors(arg));
        return {
          kind: "linear",
          angle,
          from: colors[0] ?? "#000000",
          to: colors[colors.length - 1] ?? "#ffffff",
        };
      }
      if (lower.startsWith("radial-gradient(") && layer.endsWith(")")) {
        const args = splitTopLevel(layer.slice("radial-gradient(".length, -1));
        const first = args[0] !== undefined ? splitInterpolation(args[0]) : { rest: "" };
        const colorArgs = first.interpolation
          ? first.rest.trim()
            ? [first.rest.trim(), ...args.slice(1)]
            : args.slice(1)
          : args;
        const colors = colorArgs.flatMap((arg) => extractColors(arg));
        return {
          kind: "radial",
          from: colors[0] ?? "#000000",
          to: colors[colors.length - 1] ?? "#ffffff",
          ...(first.interpolation ? { interpolation: first.interpolation } : {}),
        };
      }
      const urlMatch = layer.match(/url\(\s*(['"]?)(.*?)\1\s*\)/i);
      if (urlMatch) return { kind: "image", url: urlMatch[2] ?? "" };
      return { kind: "raw", css: layer };
    })
    .filter((layer): layer is FillLayer => layer !== null);
}

/** Serializes fill layers back to a CSS `background-image` value (null: none). */
export function formatFillLayers(layers: readonly FillLayer[]): string | null {
  if (layers.length === 0) return null;
  const css = layers.map((layer) => {
    switch (layer.kind) {
      case "linear":
        return `linear-gradient(${interpolationPrefix(layer.interpolation)}${layer.angle || "180"}deg, ${layer.from}, ${layer.to})`;
      case "radial":
        return `radial-gradient(${interpolationPrefix(layer.interpolation)}circle, ${layer.from}, ${layer.to})`;
      case "image":
        return `url("${layer.url.replace(/"/g, "%22")}")`;
      case "raw":
        return layer.css;
    }
  });
  return css.join(", ");
}

function single(value: string): AggregatedValue {
  return { kind: "single", value };
}

export function FillSection({
  color,
  backgroundImage,
  disabled = false,
  onCommitColor,
  onCommitImage,
}: {
  color: AggregatedValue;
  backgroundImage: AggregatedValue;
  disabled?: boolean;
  onCommitColor(value: string | null): void;
  onCommitImage(value: string | null): void;
}) {
  const layers =
    backgroundImage.kind === "single"
      ? parseFillLayers(backgroundImage.value)
      : [];
  const mixedLayers = backgroundImage.kind === "mixed";
  const [angleDraft, setAngleDraft] = useState<Record<number, string>>({});

  const update = (next: FillLayer[]) => {
    onCommitImage(formatFillLayers(next));
  };
  const replaceAt = (index: number, layer: FillLayer) => {
    update(layers.map((entry, at) => (at === index ? layer : entry)));
  };
  const removeAt = (index: number) => {
    update(layers.filter((_, at) => at !== index));
  };
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= layers.length) return;
    const next = [...layers];
    [next[index], next[target]] = [next[target], next[index]];
    update(next);
  };

  return (
    <div data-canvas-fill-stack className="flex flex-col gap-2">
      <ColorField
        label="Color"
        value={color}
        disabled={disabled}
        onCommit={onCommitColor}
      />

      {mixedLayers ? (
        <p className="text-[11px] text-content-muted">
          Selected layers use different fills.
        </p>
      ) : null}

      {layers.map((layer, index) => (
        <div
          key={`${layer.kind}-${index}`}
          data-canvas-fill-layer={index}
          className="flex flex-col gap-1.5 rounded-md border border-stroke bg-content/[.02] p-1.5"
        >
          <div className="flex items-center gap-1">
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-content-muted">
              {layer.kind === "linear"
                ? "Linear gradient"
                : layer.kind === "radial"
                  ? "Radial gradient"
                  : layer.kind === "image"
                    ? "Image"
                    : "Custom"}
            </span>
            <button
              type="button"
              title="Move fill up"
              aria-label={`Move fill ${index + 1} up`}
              disabled={disabled || index === 0}
              onClick={() => move(index, -1)}
              className="rounded px-1 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
            >
              ↑
            </button>
            <button
              type="button"
              title="Move fill down"
              aria-label={`Move fill ${index + 1} down`}
              disabled={disabled || index === layers.length - 1}
              onClick={() => move(index, 1)}
              className="rounded px-1 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
            >
              ↓
            </button>
            <button
              type="button"
              title="Remove fill"
              aria-label={`Remove fill ${index + 1}`}
              disabled={disabled}
              onClick={() => removeAt(index)}
              className="rounded px-1 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
            >
              ×
            </button>
          </div>
          {layer.kind === "linear" || layer.kind === "radial" ? (
            <label className="flex items-center gap-1.5 text-[11px] text-content-muted">
              <span className="w-14 shrink-0">Blend in</span>
              <select
                aria-label={`Gradient interpolation ${index + 1}`}
                disabled={disabled}
                value={layer.interpolation ?? "srgb"}
                onChange={(event) =>
                  replaceAt(index, {
                    ...layer,
                    interpolation: event.target.value as FillInterpolation,
                  })
                }
                className="h-7 min-w-0 flex-1 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none focus-visible:border-accent disabled:opacity-60"
              >
                {INTERPOLATION_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {layer.kind === "linear" ? (
            <>
              <label className="flex items-center gap-1.5 text-[11px] text-content-muted">
                <span className="w-14 shrink-0">Angle</span>
                <input
                  aria-label="Gradient angle"
                  type="number"
                  disabled={disabled}
                  value={angleDraft[index] ?? layer.angle}
                  onChange={(event) =>
                    setAngleDraft((draft) => ({
                      ...draft,
                      [index]: event.target.value,
                    }))
                  }
                  onBlur={(event) => {
                    const value = event.target.value;
                    setAngleDraft((draft) => {
                      const next = { ...draft };
                      delete next[index];
                      return next;
                    });
                    replaceAt(index, {
                      ...layer,
                      angle: value.trim() || "180",
                    });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  className="h-7 w-16 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none focus-visible:border-accent"
                />
              </label>
              <ColorField
                label="From"
                value={single(layer.from)}
                disabled={disabled}
                onCommit={(value) =>
                  replaceAt(index, { ...layer, from: value ?? "transparent" })
                }
              />
              <ColorField
                label="To"
                value={single(layer.to)}
                disabled={disabled}
                onCommit={(value) =>
                  replaceAt(index, { ...layer, to: value ?? "transparent" })
                }
              />
            </>
          ) : null}
          {layer.kind === "radial" ? (
            <>
              <ColorField
                label="From"
                value={single(layer.from)}
                disabled={disabled}
                onCommit={(value) =>
                  replaceAt(index, { ...layer, from: value ?? "transparent" })
                }
              />
              <ColorField
                label="To"
                value={single(layer.to)}
                disabled={disabled}
                onCommit={(value) =>
                  replaceAt(index, { ...layer, to: value ?? "transparent" })
                }
              />
            </>
          ) : null}
          {layer.kind === "image" ? (
            <input
              aria-label="Image fill URL"
              disabled={disabled}
              value={layer.url}
              placeholder="https://… or vibegridcanvas://…"
              onChange={(event) =>
                replaceAt(index, { ...layer, url: event.target.value })
              }
              className="h-7 w-full rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent"
            />
          ) : null}
          {layer.kind === "raw" ? (
            <input
              aria-label="Custom fill"
              disabled={disabled}
              value={layer.css}
              onChange={(event) =>
                replaceAt(index, { ...layer, css: event.target.value })
              }
              className="h-7 w-full rounded-md border border-stroke bg-transparent px-1.5 font-mono text-[11px] text-content outline-none focus-visible:border-accent"
            />
          ) : null}
        </div>
      ))}

      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          data-canvas-fill-add="linear"
          disabled={disabled}
          onClick={() =>
            update([
              ...layers,
              { kind: "linear", angle: "180", from: "#000000", to: "#ffffff" },
            ])
          }
          className="h-7 rounded-md border border-stroke px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
        >
          + Gradient
        </button>
        <button
          type="button"
          data-canvas-fill-add="radial"
          disabled={disabled}
          onClick={() =>
            update([
              ...layers,
              { kind: "radial", from: "#ffffff", to: "#000000" },
            ])
          }
          className="h-7 rounded-md border border-stroke px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
        >
          + Radial
        </button>
        <button
          type="button"
          data-canvas-fill-add="image"
          disabled={disabled}
          onClick={() => update([...layers, { kind: "image", url: "" }])}
          className="h-7 rounded-md border border-stroke px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
        >
          + Image
        </button>
      </div>
    </div>
  );
}
