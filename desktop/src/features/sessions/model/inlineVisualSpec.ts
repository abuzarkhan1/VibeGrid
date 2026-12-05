// FILE: inlineVisualSpec.ts
// Purpose: The typed spec an agent writes inside a `vibegrid-visual` code
//          fence: a list of blocks (stats, charts, tables, lists, calculator,
//          choices, tabs) the app draws with its own components. Specs carry
//          data, never markup, so the renderer needs no sandbox.
// Layer: Chat transcript (pure model, decoded by the inline visual renderer)

export const INLINE_VISUAL_FENCE_LANGUAGE = "vibegrid-visual";

/** JSON size limit for a spec; visual blocks are data, so they stay small. */
export const INLINE_VISUAL_MAX_SPEC_CHARS = 64 * 1024;
export const INLINE_VISUAL_MAX_BLOCKS = 16;

export type InlineVisualTone = "neutral" | "accent" | "success" | "warning" | "danger";

export type StatsItem = {
  label: string;
  value: string;
  detail?: string;
  trend?: "up" | "down" | "flat";
  tone?: InlineVisualTone;
};

export type BarChartItem = {
  label: string;
  value: number;
  baseline?: number;
  highlight?: boolean;
};

export type LineChartSeries = {
  name: string;
  values: (number | null)[];
};

export type TableColumn = {
  label: string;
  format?: "text" | "number" | "percent";
};

export type TableCell = string | number | null;

export type ListItem = {
  title: string;
  detail?: string;
  /** checklist: done starts ticked. steps: the item's state on the rail. */
  status?: "done" | "current" | "pending" | "failed";
  tone?: InlineVisualTone;
};

export type CompareOption = {
  title: string;
  subtitle?: string;
  highlight?: boolean;
  points: { label: string; value: string }[];
};

export type CalculatorInput = {
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
};

export type CalculatorOutput = {
  id?: string;
  label: string;
  formula: string;
  unit?: string;
  prefix?: string;
  decimals?: number;
  emphasis?: boolean;
};

export type ChoiceOption = {
  label: string;
  description?: string;
  /** Sent as the reader's next message; defaults to the label. */
  message?: string;
};

export type LeafBlock =
  | { type: "markdown"; text: string }
  | { type: "stats"; items: StatsItem[] }
  | {
      type: "bar-chart";
      title?: string;
      unit?: string;
      items: BarChartItem[];
      sort?: "none" | "value";
      baselineLabel?: string;
      valueLabel?: string;
      better?: "lower" | "higher";
    }
  | {
      type: "line-chart";
      title?: string;
      unit?: string;
      labels: string[];
      series: LineChartSeries[];
    }
  | {
      type: "table";
      title?: string;
      columns: TableColumn[];
      rows: TableCell[][];
      highlightRow?: number;
    }
  | { type: "list"; title?: string; style?: "bullets" | "numbered" | "checklist" | "steps"; items: ListItem[] }
  | { type: "callout"; tone?: "info" | "success" | "warning" | "danger"; title?: string; text: string }
  | { type: "compare"; options: CompareOption[] }
  | {
      type: "calculator";
      title?: string;
      inputs: CalculatorInput[];
      outputs: CalculatorOutput[];
    }
  | { type: "choices"; prompt?: string; options: ChoiceOption[] };

export type InlineVisualBlock = LeafBlock | { type: "tabs"; tabs: { label: string; blocks: LeafBlock[] }[] };

export type InlineVisualSpec = { blocks: InlineVisualBlock[] };

export const INLINE_VISUAL_BLOCK_TYPES = [
  "markdown",
  "stats",
  "bar-chart",
  "line-chart",
  "table",
  "list",
  "callout",
  "compare",
  "calculator",
  "choices",
  "tabs",
] as const;

const CALCULATOR_ID = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function pass<T>(value: T): Result<T> {
  return { ok: true, value };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): Result<string> {
  if (typeof value !== "string") return fail("missing text");
  if (value.length === 0) return fail("empty text");
  if (value.length > max) return fail(`text longer than ${max}`);
  return pass(value);
}

function optionalText(
  value: unknown,
  max: number,
): Result<string | undefined> {
  if (value === undefined || value === null) return pass(undefined);
  if (typeof value !== "string") return fail("text must be a string");
  if (value.length > max) return fail(`text longer than ${max}`);
  return pass(value);
}

function items<T>(
  value: unknown,
  min: number,
  max: number,
  map: (entry: unknown, index: number) => Result<T>,
): Result<T[]> {
  if (!Array.isArray(value)) return fail("expected a list");
  if (value.length < min) return fail(`expected at least ${min} items`);
  if (value.length > max) return fail(`expected at most ${max} items`);
  const mapped: T[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry = map(value[index], index);
    if (!entry.ok) return entry;
    mapped.push(entry.value);
  }
  return pass(mapped);
}

function finite(value: unknown): Result<number> {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fail("expected a finite number");
  }
  return pass(value);
}

function literal<T extends string>(value: unknown, allowed: readonly T[], label = "value"): Result<T> {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) {
    return pass(value as T);
  }
  return fail(`invalid ${label}`);
}

function optionalLiteral<T extends string>(value: unknown, allowed: readonly T[]): Result<T | undefined> {
  if (value === undefined) return pass(undefined);
  return literal(value, allowed);
}

const TONES = ["neutral", "accent", "success", "warning", "danger"] as const;

/** Validate one leaf block; `tabs` is validated by the caller (one level deep). */
function leafBlock(value: unknown): Result<LeafBlock> {
  if (!isRecord(value)) return fail("block must be an object");
  switch (value.type) {
    case "markdown": {
      const textResult = text(value.text, 8_000);
      return textResult.ok ? pass({ type: "markdown", text: textResult.value }) : textResult;
    }
    case "stats": {
      const parsed = items(value.items, 1, 6, (entry) => {
        if (!isRecord(entry)) return fail("stat must be an object");
        const label = text(entry.label, 60);
        const statValue = text(entry.value, 40);
        if (!label.ok) return label;
        if (!statValue.ok) return statValue;
        const detail = optionalText(entry.detail, 80);
        if (!detail.ok) return detail;
        const trend = optionalLiteral(entry.trend, ["up", "down", "flat"] as const);
        if (!trend.ok) return trend;
        const tone = optionalLiteral(entry.tone, TONES);
        if (!tone.ok) return tone;
        return pass({
          label: label.value,
          value: statValue.value,
          ...(detail.value !== undefined ? { detail: detail.value } : {}),
          ...(trend.value ? { trend: trend.value } : {}),
          ...(tone.value ? { tone: tone.value } : {}),
        });
      });
      return parsed.ok ? pass({ type: "stats", items: parsed.value }) : parsed;
    }
    case "bar-chart": {
      const parsedItems = items(value.items, 1, 40, (entry) => {
        if (!isRecord(entry)) return fail("bar must be an object");
        const label = text(entry.label, 60);
        const itemValue = finite(entry.value);
        if (!label.ok) return label;
        if (!itemValue.ok) return itemValue;
        const baseline = entry.baseline === undefined ? pass(undefined) : finite(entry.baseline);
        if (!baseline.ok) return baseline;
        return pass({
          label: label.value,
          value: itemValue.value,
          ...(baseline.value !== undefined ? { baseline: baseline.value } : {}),
          ...(entry.highlight === true ? { highlight: true } : {}),
        });
      });
      if (!parsedItems.ok) return parsedItems;
      const title = optionalText(value.title, 120);
      if (!title.ok) return title;
      const unit = optionalText(value.unit, 12);
      if (!unit.ok) return unit;
      const sort = optionalLiteral(value.sort, ["none", "value"] as const);
      if (!sort.ok) return sort;
      const better = optionalLiteral(value.better, ["lower", "higher"] as const);
      if (!better.ok) return better;
      const baselineLabel = optionalText(value.baselineLabel, 24);
      if (!baselineLabel.ok) return baselineLabel;
      const valueLabel = optionalText(value.valueLabel, 24);
      if (!valueLabel.ok) return valueLabel;
      return pass({
        type: "bar-chart",
        items: parsedItems.value,
        ...(title.value ? { title: title.value } : {}),
        ...(unit.value ? { unit: unit.value } : {}),
        ...(sort.value ? { sort: sort.value } : {}),
        ...(better.value ? { better: better.value } : {}),
        ...(baselineLabel.value ? { baselineLabel: baselineLabel.value } : {}),
        ...(valueLabel.value ? { valueLabel: valueLabel.value } : {}),
      });
    }
    case "line-chart": {
      const labels = items(value.labels, 2, 200, (entry) => text(entry, 24));
      if (!labels.ok) return labels;
      const series = items(value.series, 1, 6, (entry) => {
        if (!isRecord(entry)) return fail("series must be an object");
        const name = text(entry.name, 40);
        if (!name.ok) return name;
        const values = items(entry.values, 2, 200, (entryValue) => {
          if (entryValue === null) return pass(null as number | null);
          return finite(entryValue);
        });
        if (!values.ok) return values;
        return pass({ name: name.value, values: values.value });
      });
      if (!series.ok) return series;
      const title = optionalText(value.title, 120);
      if (!title.ok) return title;
      const unit = optionalText(value.unit, 12);
      if (!unit.ok) return unit;
      const aligned = series.value.every((entry) => entry.values.length === labels.value.length);
      if (!aligned) return fail("series values must match the label count");
      return pass({
        type: "line-chart",
        labels: labels.value,
        series: series.value,
        ...(title.value ? { title: title.value } : {}),
        ...(unit.value ? { unit: unit.value } : {}),
      });
    }
    case "table": {
      const columns = items(value.columns, 1, 10, (entry) => {
        if (!isRecord(entry)) return fail("column must be an object");
        const label = text(entry.label, 60);
        if (!label.ok) return label;
        const format = optionalLiteral(entry.format, ["text", "number", "percent"] as const);
        if (!format.ok) return format;
        return pass({ label: label.value, ...(format.value ? { format: format.value } : {}) });
      });
      if (!columns.ok) return columns;
      const rows = items(value.rows, 1, 200, (entry) =>
        items(entry, 1, 10, (cell) => {
          if (cell === null) return pass(null as TableCell);
          if (typeof cell === "number" && Number.isFinite(cell)) return pass(cell);
          return text(cell, 400);
        }),
      );
      if (!rows.ok) return rows;
      const width = columns.value.length;
      if (rows.value.some((row) => row.length !== width)) return fail("rows must match the column count");
      const title = optionalText(value.title, 120);
      if (!title.ok) return title;
      let highlightRow: number | undefined;
      if (value.highlightRow !== undefined) {
        if (typeof value.highlightRow !== "number" || !Number.isInteger(value.highlightRow) || value.highlightRow < 0) {
          return fail("invalid highlightRow");
        }
        highlightRow = value.highlightRow;
      }
      return pass({
        type: "table",
        columns: columns.value,
        rows: rows.value,
        ...(title.value ? { title: title.value } : {}),
        ...(highlightRow !== undefined ? { highlightRow } : {}),
      });
    }
    case "list": {
      const parsedItems = items(value.items, 1, 40, (entry) => {
        if (!isRecord(entry)) return fail("item must be an object");
        const title = text(entry.title, 200);
        if (!title.ok) return title;
        const detail = optionalText(entry.detail, 400);
        if (!detail.ok) return detail;
        const status = optionalLiteral(entry.status, ["done", "current", "pending", "failed"] as const);
        if (!status.ok) return status;
        const tone = optionalLiteral(entry.tone, TONES);
        if (!tone.ok) return tone;
        return pass({
          title: title.value,
          ...(detail.value ? { detail: detail.value } : {}),
          ...(status.value ? { status: status.value } : {}),
          ...(tone.value ? { tone: tone.value } : {}),
        });
      });
      if (!parsedItems.ok) return parsedItems;
      const style = optionalLiteral(value.style, ["bullets", "numbered", "checklist", "steps"] as const);
      if (!style.ok) return style;
      const title = optionalText(value.title, 120);
      if (!title.ok) return title;
      return pass({
        type: "list",
        items: parsedItems.value,
        ...(style.value ? { style: style.value } : {}),
        ...(title.value ? { title: title.value } : {}),
      });
    }
    case "callout": {
      const calloutText = text(value.text, 1_000);
      if (!calloutText.ok) return calloutText;
      const tone = optionalLiteral(value.tone, ["info", "success", "warning", "danger"] as const);
      if (!tone.ok) return tone;
      const title = optionalText(value.title, 120);
      if (!title.ok) return title;
      return pass({
        type: "callout",
        text: calloutText.value,
        ...(tone.value ? { tone: tone.value } : {}),
        ...(title.value ? { title: title.value } : {}),
      });
    }
    case "compare": {
      const options = items(value.options, 2, 4, (entry) => {
        if (!isRecord(entry)) return fail("option must be an object");
        const title = text(entry.title, 60);
        if (!title.ok) return title;
        const subtitle = optionalText(entry.subtitle, 80);
        if (!subtitle.ok) return subtitle;
        const points = items(entry.points, 1, 12, (point) => {
          if (!isRecord(point)) return fail("point must be an object");
          const pointLabel = text(point.label, 60);
          const pointValue = text(point.value, 120);
          if (!pointLabel.ok) return pointLabel;
          if (!pointValue.ok) return pointValue;
          return pass({ label: pointLabel.value, value: pointValue.value });
        });
        if (!points.ok) return points;
        return pass({
          title: title.value,
          points: points.value,
          ...(subtitle.value ? { subtitle: subtitle.value } : {}),
          ...(entry.highlight === true ? { highlight: true } : {}),
        });
      });
      return options.ok ? pass({ type: "compare", options: options.value }) : options;
    }
    case "calculator": {
      const inputs = items(value.inputs, 1, 8, (entry) => {
        if (!isRecord(entry)) return fail("input must be an object");
        if (typeof entry.id !== "string" || !CALCULATOR_ID.test(entry.id)) {
          return fail("invalid input id");
        }
        const label = text(entry.label, 60);
        const inputValue = finite(entry.value);
        if (!label.ok) return label;
        if (!inputValue.ok) return inputValue;
        const min = entry.min === undefined ? pass(undefined) : finite(entry.min);
        if (!min.ok) return min;
        const max = entry.max === undefined ? pass(undefined) : finite(entry.max);
        if (!max.ok) return max;
        const step = entry.step === undefined ? pass(undefined) : finite(entry.step);
        if (!step.ok) return step;
        if (step.value !== undefined && step.value <= 0) return fail("step must be positive");
        const unit = optionalText(entry.unit, 12);
        if (!unit.ok) return unit;
        return pass({
          id: entry.id,
          label: label.value,
          value: inputValue.value,
          ...(min.value !== undefined ? { min: min.value } : {}),
          ...(max.value !== undefined ? { max: max.value } : {}),
          ...(step.value !== undefined ? { step: step.value } : {}),
          ...(unit.value ? { unit: unit.value } : {}),
        });
      });
      if (!inputs.ok) return inputs;
      const outputs = items(value.outputs, 1, 8, (entry) => {
        if (!isRecord(entry)) return fail("output must be an object");
        const label = text(entry.label, 60);
        const formula = text(entry.formula, 300);
        if (!label.ok) return label;
        if (!formula.ok) return formula;
        let id: string | undefined;
        if (entry.id !== undefined) {
          if (typeof entry.id !== "string" || !CALCULATOR_ID.test(entry.id)) {
            return fail("invalid output id");
          }
          id = entry.id;
        }
        const unit = optionalText(entry.unit, 12);
        if (!unit.ok) return unit;
        const prefix = optionalText(entry.prefix, 4);
        if (!prefix.ok) return prefix;
        let decimals: number | undefined;
        if (entry.decimals !== undefined) {
          if (
            typeof entry.decimals !== "number" ||
            !Number.isInteger(entry.decimals) ||
            entry.decimals < 0 ||
            entry.decimals > 6
          ) {
            return fail("decimals must be 0-6");
          }
          decimals = entry.decimals;
        }
        return pass({
          label: label.value,
          formula: formula.value,
          ...(id ? { id } : {}),
          ...(unit.value ? { unit: unit.value } : {}),
          ...(prefix.value ? { prefix: prefix.value } : {}),
          ...(decimals !== undefined ? { decimals } : {}),
          ...(entry.emphasis === true ? { emphasis: true } : {}),
        });
      });
      if (!outputs.ok) return outputs;
      const ids = new Set(inputs.value.map((entry) => entry.id));
      for (const output of outputs.value) {
        if (output.id && ids.has(output.id)) return fail("output id collides with an input");
        ids.add(output.id ?? output.label);
      }
      const title = optionalText(value.title, 120);
      if (!title.ok) return title;
      return pass({
        type: "calculator",
        inputs: inputs.value,
        outputs: outputs.value,
        ...(title.value ? { title: title.value } : {}),
      });
    }
    case "choices": {
      const options = items(value.options, 1, 6, (entry) => {
        if (!isRecord(entry)) return fail("choice must be an object");
        const label = text(entry.label, 80);
        if (!label.ok) return label;
        const description = optionalText(entry.description, 160);
        if (!description.ok) return description;
        const message = optionalText(entry.message, 1_000);
        if (!message.ok) return message;
        return pass({
          label: label.value,
          ...(description.value ? { description: description.value } : {}),
          ...(message.value ? { message: message.value } : {}),
        });
      });
      if (!options.ok) return options;
      const prompt = optionalText(value.prompt, 200);
      if (!prompt.ok) return prompt;
      return pass({
        type: "choices",
        options: options.value,
        ...(prompt.value ? { prompt: prompt.value } : {}),
      });
    }
    default:
      return fail(`unknown block type "${String(value.type)}"`);
  }
}

/** Parse and validate a `vibegrid-visual` fence body (JSON text). */
export function parseInlineVisualSpec(source: string): Result<InlineVisualSpec> {
  if (source.length > INLINE_VISUAL_MAX_SPEC_CHARS) {
    return fail("visual spec is too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return fail("visual spec is not valid JSON");
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.blocks)) return fail("expected { blocks: [...] }");
  if (parsed.blocks.length < 1) return fail("a visual needs at least one block");
  if (parsed.blocks.length > INLINE_VISUAL_MAX_BLOCKS) {
    return fail(`a visual holds at most ${INLINE_VISUAL_MAX_BLOCKS} blocks`);
  }
  const blocks: InlineVisualBlock[] = [];
  for (const entry of parsed.blocks) {
    if (isRecord(entry) && entry.type === "tabs") {
      const tabs = items(entry.tabs, 2, 6, (tab) => {
        if (!isRecord(tab)) return fail("tab must be an object");
        const label = text(tab.label, 40);
        if (!label.ok) return label;
        const tabBlocks = items(tab.blocks, 1, INLINE_VISUAL_MAX_BLOCKS, (tabBlock) => leafBlock(tabBlock));
        if (!tabBlocks.ok) return tabBlocks;
        return pass({ label: label.value, blocks: tabBlocks.value });
      });
      if (!tabs.ok) return tabs;
      blocks.push({ type: "tabs", tabs: tabs.value });
      continue;
    }
    const block = leafBlock(entry);
    if (!block.ok) return block;
    blocks.push(block.value);
  }
  return pass({ blocks });
}
