import { useRef, useState } from "react";
import { IMAGE_MIME_TYPES } from "../model/canvasAssets";
import type { CanvasAsset } from "../model/types";
import { ColorField } from "./inspectorFields";
import type { AggregatedValue } from "./inspectorValues";

export type FillInterpolation = "srgb" | "oklab" | "oklch";

export type FillLayer =
  | {
      kind: "linear";
      angle: string;
      stops: string[];
      interpolation?: FillInterpolation;
    }
  | {
      kind: "radial";
      shape: string;
      stops: string[];
      interpolation?: FillInterpolation;
    }
  | { kind: "image"; url: string }
  | { kind: "raw"; css: string };

const INTERPOLATION_OPTIONS: ReadonlyArray<{ value: FillInterpolation; label: string }> = [
  { value: "srgb", label: "sRGB" },
  { value: "oklab", label: "OKLab" },
  { value: "oklch", label: "OKLCH" },
];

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

function splitTopLevel(value: string, separator = ","): string[] {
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
    if (char === separator && depth === 0) {
      if (separator === "," || current) parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const POSITION = /^(?:[-+]?[\d.]+(?:%|[a-z]+)?|(?:calc|min|max|clamp)\(.*\))$/i;
const LINEAR_LINE = /^(?:[-+]?[\d.]+(?:deg|rad|turn|grad)|to\s+[a-z\s]+)$/i;
const RADIAL_SHAPE = /^(?:circle|ellipse|closest-|farthest-|at\s|[-+]?[\d.])/i;

export function stopColor(stop: string | undefined): string | null {
  return (
    splitTopLevel(stop ?? "", " ").find((part) => !POSITION.test(part)) ?? null
  );
}

function withStopColor(stops: string[], index: number, color: string): string[] {
  return stops.map((stop, at) => {
    if (at !== index) return stop;
    let done = false;
    return splitTopLevel(stop, " ")
      .map((part) => {
        if (done || POSITION.test(part)) return part;
        done = true;
        return color;
      })
      .join(" ");
  });
}

function parseGradient(css: string): FillLayer | null {
  const match = /^(linear|radial)-gradient\((.*)\)$/is.exec(css);
  if (!match) return null;
  const kind = match[1].toLowerCase() as "linear" | "radial";
  const [head = "", ...tail] = splitTopLevel(match[2]);
  const { interpolation, rest } = splitInterpolation(head);
  const line = rest.trim();
  const isLine = (kind === "linear" ? LINEAR_LINE : RADIAL_SHAPE).test(line);
  const stops = isLine || !line ? tail : [line, ...tail];
  if (
    /(?:^|\s)in\s|\bhue\b/i.test(line) ||
    stops.length < 2 ||
    !stopColor(stops[0]) ||
    !stopColor(stops[stops.length - 1])
  )
    return null;
  const shared = { stops, ...(interpolation ? { interpolation } : {}) };
  if (kind === "radial")
    return { kind, shape: isLine ? line : "", ...shared };
  return {
    kind,
    angle: isLine ? line.replace(/^([-+]?[\d.]+)deg$/i, "$1") : "180",
    ...shared,
  };
}

export function parseFillLayers(value: string | null | undefined): FillLayer[] {
  if (!value) return [];
  const trimmed = value.trim();
  if (!trimmed || trimmed === "none") return [];
  return splitTopLevel(trimmed)
    .map((layer): FillLayer | null => {
      const gradient = parseGradient(layer);
      if (gradient) return gradient;
      if (/-gradient\(/i.test(layer)) return { kind: "raw", css: layer };
      const urlMatch = layer.match(/url\(\s*(['"]?)(.*?)\1\s*\)/i);
      if (urlMatch) return { kind: "image", url: urlMatch[2] ?? "" };
      return { kind: "raw", css: layer };
    })
    .filter((layer): layer is FillLayer => layer !== null);
}

function gradientLine(angle: string): string {
  const value = angle.trim() || "180";
  return Number.isNaN(Number(value)) ? value : `${value}deg`;
}

export function formatFillLayers(layers: readonly FillLayer[]): string | null {
  if (layers.length === 0) return null;
  const css = layers.map((layer) => {
    switch (layer.kind) {
      case "linear":
        return `linear-gradient(${interpolationPrefix(layer.interpolation)}${gradientLine(layer.angle)}, ${layer.stops.join(", ")})`;
      case "radial": {
        const line = `${interpolationPrefix(layer.interpolation)}${layer.shape}`.trim();
        return `radial-gradient(${[line, ...layer.stops].filter(Boolean).join(", ")})`;
      }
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

function imageLabel(url: string, assets: readonly CanvasAsset[]): string {
  if (url.startsWith("data:")) return "Embedded image";
  const id = url.replace(/^vg-asset:/, "");
  const asset = assets.find((entry) => entry.id === id);
  return asset ? (asset.name ?? "Image") : "Image unavailable";
}

export function FillSection({
  color,
  backgroundImage,
  disabled = false,
  onCommitColor,
  onCommitImage,
  assets = [],
  onImportImage,
}: {
  color: AggregatedValue;
  backgroundImage: AggregatedValue;
  disabled?: boolean;
  onCommitColor(value: string | null): void;
  onCommitImage(value: string | null): void;
  assets?: readonly CanvasAsset[];
  onImportImage?(file: File): Promise<string | null>;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const pickedRef = useRef<number | null>(null);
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
  const gradientColors = (
    layer: Extract<FillLayer, { stops: string[] }>,
    index: number,
  ) =>
    [
      { label: "From", at: 0 },
      { label: "To", at: layer.stops.length - 1 },
    ].map(({ label, at }) => (
      <ColorField
        key={label}
        label={label}
        value={single(stopColor(layer.stops[at]) ?? "")}
        disabled={disabled}
        onCommit={(value) =>
          replaceAt(index, {
            ...layer,
            stops: withStopColor(layer.stops, at, value ?? "transparent"),
          })
        }
      />
    ));
  const pickImage = (index: number | null) => {
    pickedRef.current = index;
    fileRef.current?.click();
  };
  const onFile = async (file: File) => {
    const index = pickedRef.current;
    const url = await onImportImage?.(file);
    if (!url) return;
    if (index === null) update([...layers, { kind: "image", url }]);
    else replaceAt(index, { kind: "image", url });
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
                  placeholder={layer.angle}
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
                      angle: value.trim() || layer.angle,
                    });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  className="h-7 w-16 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none focus-visible:border-accent"
                />
              </label>
              {gradientColors(layer, index)}
            </>
          ) : null}
          {layer.kind === "radial" ? gradientColors(layer, index) : null}
          {layer.kind === "image" ? (
            <div className="flex items-center gap-1.5 text-[11px] text-content-muted">
              <span data-canvas-fill-image className="min-w-0 flex-1 truncate">
                {imageLabel(layer.url, assets)}
              </span>
              <button
                type="button"
                aria-label={`Replace image fill ${index + 1}`}
                disabled={disabled || !onImportImage}
                onClick={() => pickImage(index)}
                className="h-7 rounded-md border border-stroke px-2 hover:bg-content/10 hover:text-content disabled:opacity-40"
              >
                Replace…
              </button>
            </div>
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
              { kind: "linear", angle: "180", stops: ["#000000", "#ffffff"] },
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
              { kind: "radial", shape: "circle", stops: ["#ffffff", "#000000"] },
            ])
          }
          className="h-7 rounded-md border border-stroke px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
        >
          + Radial
        </button>
        <button
          type="button"
          data-canvas-fill-add="image"
          disabled={disabled || !onImportImage}
          onClick={() => pickImage(null)}
          className="h-7 rounded-md border border-stroke px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
        >
          + Image
        </button>
        <input
          ref={fileRef}
          data-canvas-fill-image-input
          type="file"
          accept={IMAGE_MIME_TYPES.join(",")}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void onFile(file);
          }}
        />
      </div>
    </div>
  );
}
