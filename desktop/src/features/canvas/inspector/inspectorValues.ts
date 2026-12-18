// Pure value helpers for the Design Canvas inspector: CSS length parsing,
// numeric arithmetic in inputs, drag-scrubbing, mixed-value aggregation and
// box shorthand edits.

export interface CssNumber {
  value: number;
  unit: string;
}

const LENGTH_PATTERN = /^(-?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i;

/** Parses a simple CSS number + unit (`12px`, `1.5`, `50%`, `-0.5em`). */
export function parseCssNumber(raw: string | null | undefined): CssNumber | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = LENGTH_PATTERN.exec(trimmed);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  return { value, unit: match[2] ?? "" };
}

/** Formats a number without trailing zeros (max `precision` decimals). */
export function formatNumber(value: number, precision = 2): string {
  if (!Number.isFinite(value)) return "0";
  const factor = 10 ** Math.max(0, Math.min(6, precision));
  // Nudge by an epsilon so values like 1.005 (stored as 1.00499999…) round up.
  const adjusted = value + Math.sign(value) * Number.EPSILON;
  const rounded = Math.round(adjusted * factor) / factor;
  const text = rounded.toFixed(Math.max(0, Math.min(6, precision)));
  return text.replace(/\.?0+$/, "") || "0";
}

export function formatCssNumber(value: number, unit = "", precision = 2): string {
  return `${formatNumber(value, precision)}${unit}`;
}

/**
 * Evaluates a small arithmetic expression (`12 + 4`, `100/2`, `(8+2)*3`)
 * with + - * / and parentheses. Returns null when the input is not a valid
 * expression or contains anything other than numbers/operators/space.
 */
export function evaluateNumericExpression(input: string): number | null {
  const source = input.trim().replace(/^=\s*/, "");
  if (!source) return null;
  if (!/^[0-9+\-*/().\s]+$/.test(source)) return null;
  let index = 0;

  const skipSpace = () => {
    while (index < source.length && /\s/.test(source[index])) index += 1;
  };

  const parseExpression = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    for (;;) {
      skipSpace();
      const op = source[index];
      if (op !== "+" && op !== "-") return left;
      index += 1;
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    for (;;) {
      skipSpace();
      const op = source[index];
      if (op !== "*" && op !== "/") return left;
      index += 1;
      const right = parseFactor();
      if (right === null) return null;
      if (op === "/") {
        if (right === 0) return null;
        left /= right;
      } else {
        left *= right;
      }
    }
  };

  const parseFactor = (): number | null => {
    skipSpace();
    if (source[index] === "+") {
      index += 1;
      return parseFactor();
    }
    if (source[index] === "-") {
      index += 1;
      const value = parseFactor();
      return value === null ? null : -value;
    }
    if (source[index] === "(") {
      index += 1;
      const value = parseExpression();
      skipSpace();
      if (value === null || source[index] !== ")") return null;
      index += 1;
      return value;
    }
    const start = index;
    while (index < source.length && /[0-9.]/.test(source[index])) index += 1;
    if (index === start) return null;
    const value = Number.parseFloat(source.slice(start, index));
    return Number.isFinite(value) ? value : null;
  };

  const result = parseExpression();
  skipSpace();
  if (result === null || index !== source.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

export interface NumericEditResult {
  /** Formatted CSS value ready for a style declaration. */
  value: string;
  number: number;
  unit: string;
}

/**
 * Applies user input to a numeric CSS field. Accepts plain numbers, numbers
 * with units, or arithmetic expressions; keeps the existing unit unless the
 * input names one. Returns null when the input is not numeric.
 */
export function applyNumericEdit(
  current: string | null | undefined,
  input: string,
  options?: { unit?: string; min?: number; max?: number; precision?: number },
): NumericEditResult | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const existing = parseCssNumber(current);
  const explicit = parseCssNumber(trimmed);
  let value: number | null = null;
  let unit = explicit?.unit || existing?.unit || options?.unit || "";
  if (explicit && !/[+\-*/]/.test(trimmed.slice(1))) {
    value = explicit.value;
  } else {
    const evaluated = evaluateNumericExpression(trimmed);
    if (evaluated !== null) value = evaluated;
  }
  if (value === null || !Number.isFinite(value)) return null;
  if (options?.min !== undefined) value = Math.max(options.min, value);
  if (options?.max !== undefined) value = Math.min(options.max, value);
  const precision = options?.precision ?? 2;
  return {
    value: formatCssNumber(value, unit, precision),
    number: Math.round(value * 10 ** precision) / 10 ** precision,
    unit,
  };
}

/** Computes the next value while dragging a numeric field's label. */
export function scrubNumericValue(
  start: number,
  dx: number,
  step = 1,
  options?: { shift?: boolean; alt?: boolean; min?: number; max?: number; precision?: number },
): number {
  const factor = options?.shift ? 10 : options?.alt ? 0.1 : 1;
  let next = start + dx * step * factor;
  if (options?.min !== undefined) next = Math.max(options.min, next);
  if (options?.max !== undefined) next = Math.min(options.max, next);
  const precision = options?.precision ?? 2;
  const round = 10 ** precision;
  return Math.round(next * round) / round;
}

export type AggregatedValue =
  | { kind: "empty" }
  | { kind: "single"; value: string }
  | { kind: "mixed" };

/** Collapses the values of a property across selected layers. */
export function aggregateValues(
  values: ReadonlyArray<string | null | undefined>,
): AggregatedValue {
  let seen: string | null = null;
  let count = 0;
  for (const raw of values) {
    const value = (raw ?? "").trim();
    if (!value) continue;
    count += 1;
    if (seen === null) seen = value;
    else if (seen !== value) return { kind: "mixed" };
  }
  if (count === 0 || seen === null) return { kind: "empty" };
  return { kind: "single", value: seen };
}

export function aggregatedText(result: AggregatedValue): string {
  if (result.kind === "single") return result.value;
  if (result.kind === "mixed") return "Mixed";
  return "";
}

/** Splits a CSS box shorthand (`padding`, `margin`) into top/right/bottom/left. */
export function expandBoxShorthand(
  shorthand: string | null | undefined,
): { top: string; right: string; bottom: string; left: string } {
  const parts = (shorthand ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { top: "", right: "", bottom: "", left: "" };
  if (parts.length === 1) {
    return { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
  }
  if (parts.length === 2) {
    return { top: parts[0], right: parts[1], bottom: parts[0], left: parts[1] };
  }
  if (parts.length === 3) {
    return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[1] };
  }
  return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] };
}

export type BoxSide = "top" | "right" | "bottom" | "left";

export function boxShorthand(parts: {
  top: string;
  right: string;
  bottom: string;
  left: string;
}): string {
  const { top, right, bottom, left } = parts;
  if (!top && !right && !bottom && !left) return "";
  if (top === right && top === bottom && top === left) return top;
  if (top === bottom && right === left) return `${top} ${right}`;
  if (right === left) return `${top} ${right} ${bottom}`;
  return `${top} ${right} ${bottom} ${left}`;
}

/**
 * Computes style changes to set one side of a box shorthand property.
 * When a shorthand exists it is expanded into the four longhands and removed
 * in the same batch, so clearing a side works even with a shorthand present.
 */
export function boxSideChanges(
  style: Record<string, string>,
  property: "padding" | "margin",
  side: BoxSide,
  value: string | null,
): Record<string, string | null> {
  const changes: Record<string, string | null> = {};
  const sides = ["top", "right", "bottom", "left"] as const;
  const shorthand = style[property];
  const longhandValue = (entry: BoxSide) => style[`${property}-${entry}`];
  const current = {
    top: longhandValue("top") ?? expandBoxShorthand(shorthand).top,
    right: longhandValue("right") ?? expandBoxShorthand(shorthand).right,
    bottom: longhandValue("bottom") ?? expandBoxShorthand(shorthand).bottom,
    left: longhandValue("left") ?? expandBoxShorthand(shorthand).left,
  };
  const next = { ...current };
  const trimmed = (value ?? "").trim();
  next[side] = trimmed;
  if (shorthand !== undefined) {
    changes[property] = null;
    for (const entry of sides) {
      const currentLonghand = style[`${property}-${entry}`];
      if (next[entry]) changes[`${property}-${entry}`] = next[entry];
      else if (currentLonghand !== undefined) changes[`${property}-${entry}`] = null;
    }
    return changes;
  }
  if (next[side]) changes[`${property}-${side}`] = next[side];
  else changes[`${property}-${side}`] = null;
  return changes;
}

/** Numeric constraints used by inspector fields. */
export const INSPECTOR_NUMERIC_LIMITS: Record<
  string,
  { min?: number; max?: number; step?: number }
> = {
  opacity: { min: 0, max: 1, step: 0.01 },
  "font-size": { min: 1, max: 1024, step: 1 },
  "line-height": { min: 0, max: 20, step: 0.05 },
  "letter-spacing": { min: -100, max: 200, step: 0.1 },
  "border-radius": { min: 0, max: 4096, step: 1 },
  "border-width": { min: 0, max: 512, step: 1 },
  "border-top-width": { min: 0, max: 512, step: 1 },
  "border-right-width": { min: 0, max: 512, step: 1 },
  "border-bottom-width": { min: 0, max: 512, step: 1 },
  "border-left-width": { min: 0, max: 512, step: 1 },
  "outline-width": { min: 0, max: 512, step: 1 },
  "text-stroke-width": { min: 0, max: 64, step: 0.5 },
  "-webkit-text-stroke-width": { min: 0, max: 64, step: 0.5 },
  width: { min: 0, max: 100_000, step: 1 },
  height: { min: 0, max: 100_000, step: 1 },
  "min-width": { min: 0, max: 100_000, step: 1 },
  "min-height": { min: 0, max: 100_000, step: 1 },
  "max-width": { min: 0, max: 100_000, step: 1 },
  "max-height": { min: 0, max: 100_000, step: 1 },
  "font-weight": { min: 1, max: 1000, step: 100 },
  gap: { min: 0, max: 4096, step: 1 },
  "row-gap": { min: 0, max: 4096, step: 1 },
  "column-gap": { min: 0, max: 4096, step: 1 },
  "flex-grow": { min: 0, max: 100, step: 0.1 },
  "flex-shrink": { min: 0, max: 100, step: 0.1 },
  padding: { min: 0, max: 4096, step: 1 },
  "padding-top": { min: 0, max: 4096, step: 1 },
  "padding-right": { min: 0, max: 4096, step: 1 },
  "padding-bottom": { min: 0, max: 4096, step: 1 },
  "padding-left": { min: 0, max: 4096, step: 1 },
  margin: { min: -4096, max: 4096, step: 1 },
  "margin-top": { min: -4096, max: 4096, step: 1 },
  "margin-right": { min: -4096, max: 4096, step: 1 },
  "margin-bottom": { min: -4096, max: 4096, step: 1 },
  "margin-left": { min: -4096, max: 4096, step: 1 },
  "outline-offset": { min: -512, max: 512, step: 1 },
  "text-underline-offset": { min: -64, max: 512, step: 0.5 },
  top: { step: 1 },
  right: { step: 1 },
  bottom: { step: 1 },
  left: { step: 1 },
  rotate: { min: -360, max: 360, step: 1 },
};

export function numericLimitsFor(property: string) {
  return INSPECTOR_NUMERIC_LIMITS[property] ?? { step: 1 };
}

// ---------------------------------------------------------------------------
// Constraints (absolute layers)
// ---------------------------------------------------------------------------

export type PinAxis = "x" | "y";
/** Which edge an absolute layer keeps its distance to: start, end, both or centre. */
export type Pin = "start" | "end" | "center" | "stretch";

const PIN_PROPERTIES = {
  x: { start: "left", end: "right", size: "width" },
  y: { start: "top", end: "bottom", size: "height" },
} as const;

export const pinProperties = (axis: PinAxis) => PIN_PROPERTIES[axis];

const isSetInset = (value: string | undefined): boolean =>
  value !== undefined && value.trim() !== "" && value.trim() !== "auto";

/** The pin of one axis from the specified inset and size values of the layer. */
export function readPin(input: { start?: string; end?: string; size?: string }): Pin {
  if (isSetInset(input.start) && /^(?:calc\(\s*)?50%/.test(input.start!.trim())) {
    return "center";
  }
  if (isSetInset(input.start) && isSetInset(input.end)) {
    return isSetInset(input.size) ? "start" : "stretch";
  }
  if (isSetInset(input.end)) return "end";
  return "start";
}

/** `left: calc(50% + 12px)`: the start edge kept at a distance from the container's centre. */
export function centeredInset(delta: number): string {
  const amount = Number(formatNumber(Math.abs(delta)));
  if (amount === 0) return "50%";
  return `calc(50% ${delta < 0 ? "-" : "+"} ${amount}px)`;
}

const pxValue = (value: number) => `${formatNumber(value)}px`;

/**
 * Expands a declared `inset` shorthand into its longhands before one of them
 * changes, so editing `left` never leaves a stale `inset` overriding it.
 */
export function insetExpansion(
  style: Record<string, string>,
): Record<string, string | null> {
  if (style.inset === undefined) return {};
  const parts = style.inset.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { inset: null };
  const values =
    parts.length === 1
      ? [parts[0], parts[0], parts[0], parts[0]]
      : parts.length === 2
        ? [parts[0], parts[1], parts[0], parts[1]]
        : parts.length === 3
          ? [parts[0], parts[1], parts[2], parts[1]]
          : [parts[0], parts[1], parts[2], parts[3]];
  const sides = ["top", "right", "bottom", "left"] as const;
  const patch: Record<string, string | null> = { inset: null };
  sides.forEach((side, index) => {
    const value = values[index];
    if (value && value !== "auto" && style[side] === undefined) patch[side] = value;
  });
  return patch;
}

/**
 * The patch that pins `axis` to `pin` and keeps the layer where it is. `start`
 * and `end` are the used insets, `size` the layer's border box and `container`
 * its containing block, all in px. Leaving a stretch fixes the size it had.
 */
export function pinPatch(input: {
  axis: PinAxis;
  pin: Pin;
  current: Pin;
  start: number;
  end: number;
  size: number;
  container: number;
}): Record<string, string | null> {
  const { start, end, size } = PIN_PROPERTIES[input.axis];
  const keepSize =
    input.current === "stretch" && input.pin !== "stretch"
      ? { [size]: pxValue(input.size) }
      : {};
  switch (input.pin) {
    case "start":
      return { [start]: pxValue(input.start), [end]: null, ...keepSize };
    case "end":
      return { [start]: null, [end]: pxValue(input.end), ...keepSize };
    case "center":
      return {
        [start]: centeredInset(input.start - input.container / 2),
        [end]: null,
        ...keepSize,
      };
    case "stretch":
      return { [start]: pxValue(input.start), [end]: pxValue(input.end), [size]: null };
  }
}

/**
 * Moves the start edge to `next` (the X or Y field) through whichever inset the
 * pin keeps, so a layer pinned right or centre stays pinned.
 */
export function pinnedPositionPatch(input: {
  axis: PinAxis;
  pin: Pin;
  start: number;
  end: number;
  container: number;
  next: number;
}): Record<string, string | null> {
  const { start, end } = PIN_PROPERTIES[input.axis];
  const delta = input.next - input.start;
  switch (input.pin) {
    case "end":
      return { [end]: pxValue(input.end - delta) };
    case "center":
      return { [start]: centeredInset(input.next - input.container / 2) };
    case "stretch":
      return { [start]: pxValue(input.next), [end]: pxValue(input.end - delta) };
    default:
      return { [start]: pxValue(input.next) };
  }
}

/** Parses an inset or size declaration to px against a container size. */
export function parsePinNumber(
  raw: string | undefined,
  container: number,
): number | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (!value || value === "auto") return null;
  const pxMatch = /^(-?\d+(?:\.\d+)?)px$/.exec(value);
  if (pxMatch) return Number(pxMatch[1]);
  const percentMatch = /^(-?\d+(?:\.\d+)?)%$/.exec(value);
  if (percentMatch) return (container * Number(percentMatch[1])) / 100;
  const calcMatch = /^calc\(\s*50%\s*([+-])\s*(\d+(?:\.\d+)?)px\s*\)$/.exec(value);
  if (calcMatch) {
    const delta = Number(calcMatch[2]) * (calcMatch[1] === "-" ? -1 : 1);
    return container / 2 + delta;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export interface PinGeometry {
  pin: Pin;
  start: number;
  end: number;
  size: number;
  container: number;
}

/** Resolves the numeric pin geometry of one axis from declared styles and measurements. */
export function pinGeometry(input: {
  axis: PinAxis;
  style: Record<string, string>;
  container: number;
  measured?: { start: number; size: number };
}): PinGeometry {
  const props = PIN_PROPERTIES[input.axis];
  const container = Math.max(1, input.container);
  const rawStart = input.style[props.start];
  const rawEnd = input.style[props.end];
  const rawSize = input.style[props.size];
  const pin = readPin({ start: rawStart, end: rawEnd, size: rawSize });
  let start = parsePinNumber(rawStart, container);
  let end = parsePinNumber(rawEnd, container);
  let size = parsePinNumber(rawSize, container);
  if (size === null && input.measured) size = input.measured.size;
  if (start === null && end === null && input.measured) {
    start = input.measured.start;
  }
  if (size === null) {
    size = Math.max(0, container - (start ?? 0) - (end ?? 0));
  }
  if (pin === "stretch") {
    if (start === null) start = 0;
    if (end === null) end = 0;
    size = Math.max(0, container - start - end);
  } else {
    if (start === null && end !== null) start = container - end - size;
    if (end === null && start !== null) end = container - start - size;
    if (start === null) start = 0;
    if (end === null) end = Math.max(0, container - start - size);
  }
  return { pin, start, end, size, container };
}
