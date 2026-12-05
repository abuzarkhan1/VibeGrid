// FILE: InlineVisualBlocks.tsx
// Purpose: Draws a validated inline visual spec with app components: stat
//          cards, CSS bar charts, SVG line charts, tables, lists, callouts,
//          comparisons, a live calculator, follow-up choices, and tabs. Specs
//          carry data only, so nothing here needs a sandbox.
// Layer: Chat transcript UI

import { memo, useMemo, useState } from "react";
import { Streamdown, defaultRehypePlugins } from "streamdown";
import { harden } from "rehype-harden";
import type { PluggableList } from "unified";
import {
  useInlineVisualSend,
} from "../model/inlineVisualContext";
import { compileInlineVisualFormula } from "../model/inlineVisualFormula";
import {
  INLINE_VISUAL_BLOCK_TYPES,
  type InlineVisualBlock,
  type InlineVisualSpec,
  type LeafBlock,
} from "../model/inlineVisualSpec";

const VISUAL_MARKDOWN_REHYPE: PluggableList = [
  defaultRehypePlugins.raw,
  defaultRehypePlugins.sanitize,
  [
    harden,
    {
      // Visual markdown is agent data: links/images stay inert by default.
      allowedImagePrefixes: [],
      allowedLinkPrefixes: [],
      allowDataImages: false,
      imageBlockPolicy: "remove" as const,
    },
  ],
];

const TONE_TEXT: Record<string, string> = {
  neutral: "text-content",
  accent: "text-content",
  success: "text-diff-add-fg",
  warning: "text-state-warning",
  danger: "text-state-danger",
};

const TONE_BORDER: Record<string, string> = {
  info: "border-content/15",
  success: "border-diff-add-fg/40",
  warning: "border-state-warning/40",
  danger: "border-state-danger/40",
};

const TONE_BG: Record<string, string> = {
  info: "bg-content/[0.04]",
  success: "bg-diff-add-fg/10",
  warning: "bg-state-warning/10",
  danger: "bg-state-danger/10",
};

export const InlineVisualBlocks = memo(function InlineVisualBlocks({
  spec,
}: {
  spec: InlineVisualSpec;
}) {
  return (
    <div className="not-prose my-1 flex flex-col gap-2" dir="ltr">
      {spec.blocks.map((block, index) => (
        <VisualBlock key={index} block={block} />
      ))}
    </div>
  );
});

function VisualBlock({ block }: { block: InlineVisualBlock }) {
  if (block.type === "tabs") return <TabsBlockView block={block} />;
  return <LeafBlockView block={block} />;
}

function LeafBlockView({ block }: { block: LeafBlock }) {
  switch (block.type) {
    case "markdown":
      return (
        <div className="text-sm leading-6 text-content/85 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
          <Streamdown rehypePlugins={VISUAL_MARKDOWN_REHYPE}>
            {block.text}
          </Streamdown>
        </div>
      );
    case "stats":
      return (
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {block.items.map((item, index) => (
            <div
              key={index}
              className="rounded-lg border border-stroke bg-content/[0.03] px-2.5 py-2"
            >
              <p className="truncate text-[11px] text-content-muted">{item.label}</p>
              <p
                className={`truncate text-lg font-semibold leading-tight tabular-nums ${
                  item.tone ? TONE_TEXT[item.tone] : "text-content"
                }`}
              >
                {item.value}
              </p>
              {item.detail ? (
                <p
                  className={`truncate text-[11px] ${
                    item.trend === "up"
                      ? "text-diff-add-fg"
                      : item.trend === "down"
                        ? "text-state-danger"
                        : "text-content-muted"
                  }`}
                >
                  {item.detail}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      );
    case "bar-chart":
      return <BarChart block={block} />;
    case "line-chart":
      return <LineChart block={block} />;
    case "table":
      return <VisualTable block={block} />;
    case "list":
      return <VisualList block={block} />;
    case "callout":
      return (
        <div
          className={`rounded-lg border px-3 py-2 ${TONE_BORDER[block.tone ?? "info"]} ${TONE_BG[block.tone ?? "info"]}`}
        >
          {block.title ? (
            <p className="text-[12px] font-medium text-content">{block.title}</p>
          ) : null}
          <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-content/80">
            {block.text}
          </p>
        </div>
      );
    case "compare":
      return (
        <div
          className="grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${Math.min(block.options.length, 4)}, minmax(0, 1fr))` }}
        >
          {block.options.map((option, index) => (
            <div
              key={index}
              className={`rounded-lg border px-2.5 py-2 ${
                option.highlight
                  ? "border-content/40 bg-content/[0.06]"
                  : "border-stroke bg-content/[0.02]"
              }`}
            >
              <p className="truncate text-[12.5px] font-medium text-content">
                {option.title}
              </p>
              {option.subtitle ? (
                <p className="truncate text-[11px] text-content-muted">
                  {option.subtitle}
                </p>
              ) : null}
              <dl className="mt-1 flex flex-col gap-0.5">
                {option.points.map((point, pointIndex) => (
                  <div key={pointIndex} className="flex min-w-0 items-baseline gap-1.5">
                    <dt className="shrink-0 text-[11px] text-content-muted">
                      {point.label}
                    </dt>
                    <dd className="min-w-0 flex-1 truncate text-right text-[11.5px] tabular-nums text-content/80">
                      {point.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      );
    case "calculator":
      return <Calculator block={block} />;
    case "choices":
      return <Choices block={block} />;
    default:
      return null;
  }
}

function VisualCard({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-stroke bg-content/[0.02] px-3 py-2">
      {title ? (
        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-content-muted">
          {title}
        </p>
      ) : null}
      {children}
    </div>
  );
}

function BarChart({
  block,
}: {
  block: Extract<LeafBlock, { type: "bar-chart" }>;
}) {
  const items =
    block.sort === "value"
      ? [...block.items].sort((left, right) => right.value - left.value)
      : block.items;
  const max = Math.max(
    0,
    ...items.flatMap((item) => [item.value, item.baseline ?? item.value]),
  );
  const span = max > 0 ? max : 1;
  const betterIsLower = block.better === "lower";
  return (
    <VisualCard title={block.title}>
      <div className="flex flex-col gap-1.5">
        {items.map((item, index) => {
          const baseline = item.baseline;
          const improved =
            baseline === undefined || baseline === 0
              ? false
              : betterIsLower
                ? item.value < baseline
                : item.value > baseline;
          return (
            <div key={index} className="flex min-w-0 items-center gap-2">
              <span className="w-28 shrink-0 truncate text-right text-[11.5px] text-content/60">
                {item.label}
              </span>
              <div className="relative min-w-0 flex-1">
                {item.baseline !== undefined ? (
                  <div
                    className="absolute inset-y-0 left-0 rounded bg-content/10"
                    style={{ width: `${Math.min(100, (item.baseline / span) * 100)}%` }}
                    title={block.baselineLabel ?? "Baseline"}
                  />
                ) : null}
                <div
                  className={`relative h-4 rounded ${item.highlight ? "bg-content/75" : "bg-content/40"}`}
                  style={{ width: `${Math.max(2, Math.min(100, (item.value / span) * 100))}%` }}
                />
              </div>
              <span
                className={`w-20 shrink-0 text-right text-[11.5px] tabular-nums ${
                  improved ? "text-diff-add-fg" : "text-content/70"
                }`}
              >
                {item.value}
                {block.unit ? ` ${block.unit}` : ""}
              </span>
            </div>
          );
        })}
      </div>
      {items.some((item) => item.baseline !== undefined) ? (
        <p className="mt-1.5 text-[10.5px] text-content-muted">
          {block.baselineLabel ?? "Baseline"} → {block.valueLabel ?? "Now"}
          {block.better ? ` · lower is ${betterIsLower ? "better" : "worse"}` : ""}
        </p>
      ) : null}
    </VisualCard>
  );
}

function LineChart({
  block,
}: {
  block: Extract<LeafBlock, { type: "line-chart" }>;
}) {
  const width = 560;
  const height = 160;
  const padX = 28;
  const padY = 14;
  const values = block.series
    .flatMap((series) => series.values)
    .filter((value): value is number => value !== null);
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const span = max - min || 1;
  const columns = Math.max(1, block.labels.length - 1);
  const x = (index: number) => padX + (index / columns) * (width - padX * 2);
  const y = (value: number) => padY + (1 - (value - min) / span) * (height - padY * 2);
  const colors = ["bg-content/70", "text-diff-add-fg", "text-state-danger", "text-state-warning"];
  const strokes = ["stroke-content/70", "stroke-diff-add-fg", "stroke-state-danger", "stroke-state-warning"];
  return (
    <VisualCard title={block.title}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-40 w-full"
        role="img"
        aria-label={block.title ?? "Line chart"}
      >
        {[0, 0.5, 1].map((fraction) => {
          const value = min + fraction * span;
          return (
            <g key={fraction}>
              <line
                x1={padX}
                x2={width - padX}
                y1={y(value)}
                y2={y(value)}
                className="stroke-stroke"
                strokeWidth={1}
              />
              <text
                x={padX - 6}
                y={y(value) + 3}
                textAnchor="end"
                className="fill-content/40 text-[9px] tabular-nums"
              >
                {Number.isInteger(value) ? value : value.toFixed(1)}
              </text>
            </g>
          );
        })}
        {block.series.map((series, seriesIndex) => {
          const segments: string[] = [];
          let open = false;
          series.values.forEach((value, index) => {
            if (value === null) {
              open = false;
              return;
            }
            segments.push(`${open ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`);
            open = true;
          });
          return (
            <path
              key={seriesIndex}
              d={segments.join(" ")}
              fill="none"
              className={strokes[seriesIndex % strokes.length]}
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
        {block.labels.map((label, index) =>
          index % Math.ceil(block.labels.length / 7) === 0 || index === block.labels.length - 1 ? (
            <text
              key={index}
              x={x(index)}
              y={height - 2}
              textAnchor="middle"
              className="fill-content/40 text-[9px]"
            >
              {label}
            </text>
          ) : null,
        )}
      </svg>
      {block.series.length > 1 || block.unit ? (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[10.5px] text-content-muted">
          {block.series.map((series, index) => (
            <span key={index} className="inline-flex items-center gap-1">
              <span
                aria-hidden
                className={`inline-block h-0.5 w-3 rounded ${colors[index % colors.length]}`}
              />
              {series.name}
            </span>
          ))}
          {block.unit ? <span>in {block.unit}</span> : null}
        </p>
      ) : null}
    </VisualCard>
  );
}

function VisualTable({
  block,
}: {
  block: Extract<LeafBlock, { type: "table" }>;
}) {
  function formatCell(cell: string | number | null, format?: string) {
    if (cell === null) return "";
    if (format === "percent" && typeof cell === "number") {
      return `${(cell * 100).toFixed(1).replace(/\.0$/, "")}%`;
    }
    if (typeof cell === "number") return String(cell);
    return cell;
  }
  return (
    <VisualCard title={block.title}>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr>
              {block.columns.map((column, index) => (
                <th
                  key={index}
                  className={`border-b border-stroke px-2 py-1 font-medium text-content-muted ${
                    column.format && column.format !== "text"
                      ? "text-right tabular-nums"
                      : "text-left"
                  }`}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr
                key={rowIndex}
                className={
                  block.highlightRow === rowIndex ? "bg-selection/60" : undefined
                }
              >
                {row.map((cell, cellIndex) => {
                  const format = block.columns[cellIndex]?.format;
                  return (
                    <td
                      key={cellIndex}
                      className={`px-2 py-1 text-content/80 ${
                        format && format !== "text"
                          ? "text-right tabular-nums"
                          : "text-left"
                      }`}
                    >
                      {formatCell(cell, format)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </VisualCard>
  );
}

function VisualList({
  block,
}: {
  block: Extract<LeafBlock, { type: "list" }>;
}) {
  const [ticked, setTicked] = useState<Set<number>>(() => {
    if (block.style !== "checklist") return new Set();
    return new Set(
      block.items
        .map((item, index) => (item.status === "done" ? index : -1))
        .filter((index) => index >= 0),
    );
  });
  function toggle(index: number) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }
  return (
    <VisualCard title={block.title}>
      <ol className="flex flex-col gap-1">
        {block.items.map((item, index) => {
          const status =
            block.style === "checklist" && item.status === undefined
              ? ticked.has(index)
                ? "done"
                : "pending"
              : item.status;
          return (
            <li key={index} className="flex min-w-0 items-start gap-2">
              {block.style === "numbered" ? (
                <span className="mt-0.5 w-4 shrink-0 text-right text-[11px] tabular-nums text-content/40">
                  {index + 1}
                </span>
              ) : null}
              {block.style === "checklist" ? (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={status === "done"}
                  aria-label={item.title}
                  onClick={() => toggle(index)}
                  className={`mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-[3px] border ${
                    status === "done"
                      ? "border-content/60 bg-content/60 text-surface"
                      : "border-content/25 text-transparent hover:border-content/40"
                  }`}
                >
                  <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="m2.5 6 2.5 2.5 4.5-5" />
                  </svg>
                </button>
              ) : null}
              {block.style === "steps" ? (
                <span
                  aria-hidden
                  className={`mt-1 size-2 shrink-0 rounded-full ${
                    status === "done"
                      ? "bg-diff-add-fg"
                      : status === "current"
                        ? "bg-content ring-2 ring-content/30"
                        : status === "failed"
                          ? "bg-state-danger"
                          : "bg-content/25"
                  }`}
                />
              ) : null}
              {block.style === "bullets" ? (
                <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-content/40" />
              ) : null}
              <div className="min-w-0 flex-1">
                <p
                  className={`text-[12.5px] leading-snug ${
                    status === "done"
                      ? "text-content-muted line-through"
                      : item.tone
                        ? TONE_TEXT[item.tone]
                        : "text-content/85"
                  }`}
                >
                  {item.title}
                  {block.style === "steps" && status === "current" ? (
                    <span className="ml-1.5 rounded bg-content/10 px-1 py-px text-[10px] text-content/60">
                      current
                    </span>
                  ) : null}
                </p>
                {item.detail ? (
                  <p className="text-[11px] leading-snug text-content-muted">
                    {item.detail}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </VisualCard>
  );
}

function Calculator({
  block,
}: {
  block: Extract<LeafBlock, { type: "calculator" }>;
}) {
  const [inputs, setInputs] = useState(() =>
    Object.fromEntries(block.inputs.map((entry) => [entry.id, entry.value])),
  );
  const compiled = useMemo(() => {
    // Outputs may reference input ids and earlier output ids; compile each
    // output against the growing set, in order (VibeGrid's calculator does the
    // same). Positional results cover outputs without an id.
    const variables = new Set(block.inputs.map((entry) => entry.id));
    return block.outputs.map((output) => {
      const compiled = compileInlineVisualFormula(output.formula, variables);
      if (output.id) variables.add(output.id);
      return { output, compiled };
    });
  }, [block]);
  // Evaluate in order; slot values by position so id-less outputs still show.
  const values: number[] = [];
  const results: Record<string, number> = { ...inputs };
  for (const { output, compiled: formula } of compiled) {
    if (!formula.ok) {
      values.push(Number.NaN);
      continue;
    }
    const value = formula.formula.evaluate(results);
    values.push(value);
    if (output.id) results[output.id] = value;
  }
  function update(id: string, value: number) {
    setInputs((prev) => ({ ...prev, [id]: value }));
  }
  return (
    <VisualCard title={block.title}>
      <div className="grid gap-2 sm:grid-cols-2">
        {block.inputs.map((entry) => (
          <label key={entry.id} className="flex flex-col gap-0.5">
            <span className="text-[11px] text-content-muted">
              {entry.label}
              {entry.unit ? ` (${entry.unit})` : ""}
            </span>
            <input
              type="number"
              value={Number.isFinite(inputs[entry.id]) ? inputs[entry.id] : ""}
              min={entry.min}
              max={entry.max}
              step={entry.step ?? "any"}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) update(entry.id, value);
              }}
              className="w-full rounded-md border border-stroke bg-transparent px-2 py-1 text-[12.5px] tabular-nums text-content focus:outline-none"
            />
          </label>
        ))}
      </div>
      <dl className="mt-2 flex flex-col gap-1 border-t border-stroke pt-2">
        {compiled.map(({ output, compiled: formula }, index) => {
          const value = formula.ok ? values[index] : Number.NaN;
          const shown = Number.isFinite(value)
            ? value.toFixed(output.decimals ?? 2)
            : "—";
          return (
            <div key={index} className="flex min-w-0 items-baseline gap-2">
              <dt className="min-w-0 flex-1 truncate text-[11.5px] text-content-muted">
                {output.label}
              </dt>
              <dd
                className={`shrink-0 tabular-nums ${
                  output.emphasis
                    ? "text-base font-semibold text-content"
                    : "text-[12.5px] text-content/80"
                }`}
              >
                {output.prefix ?? ""}
                {shown}
                {output.unit ? ` ${output.unit}` : ""}
              </dd>
            </div>
          );
        })}
      </dl>
    </VisualCard>
  );
}

function Choices({
  block,
}: {
  block: Extract<LeafBlock, { type: "choices" }>;
}) {
  const send = useInlineVisualSend();
  return (
    <div className="flex flex-col gap-1">
      {block.prompt ? (
        <p className="text-[11.5px] text-content-muted">{block.prompt}</p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {block.options.map((option, index) => (
          <button
            key={index}
            type="button"
            disabled={!send}
            title={send ? option.message ?? option.label : "Choices need a chat"}
            onClick={() => send?.(option.message ?? option.label)}
            className="rounded-lg border border-stroke bg-content/[0.03] px-2.5 py-1.5 text-left text-[12px] text-content/80 enabled:hover:border-content/40 enabled:hover:bg-content/[0.07] enabled:hover:text-content disabled:opacity-50"
          >
            <span className="block font-medium">{option.label}</span>
            {option.description ? (
              <span className="block text-[11px] text-content-muted">
                {option.description}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

function TabsBlockView({
  block,
}: {
  block: Extract<InlineVisualBlock, { type: "tabs" }>;
}) {
  const [active, setActive] = useState(0);
  const index = Math.min(active, block.tabs.length - 1);
  return (
    <div className="rounded-lg border border-stroke bg-content/[0.02] px-3 py-2">
      <div className="mb-2 flex gap-1" role="tablist">
        {block.tabs.map((tab, tabIndex) => (
          <button
            key={tabIndex}
            type="button"
            role="tab"
            aria-selected={tabIndex === index}
            onClick={() => setActive(tabIndex)}
            className={`rounded-md px-2 py-1 text-[11.5px] ${
              tabIndex === index
                ? "bg-content/10 font-medium text-content"
                : "text-content-muted hover:bg-content/5 hover:text-content"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2" role="tabpanel">
        {block.tabs[index]?.blocks.map((leaf, leafIndex) => (
          <LeafBlockView key={leafIndex} block={leaf} />
        ))}
      </div>
    </div>
  );
}

/** Registry list, for tests and docs. */
export const INLINE_VISUAL_RENDERED_TYPES = INLINE_VISUAL_BLOCK_TYPES;
