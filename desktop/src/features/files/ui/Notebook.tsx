import { lazy, useState } from "react";
import { AgentMarkdown } from "../../sessions/ui/AgentMarkdown";
import { PreviewFrame } from "./PreviewFrame";
import { SvgPreview } from "./SvgPreview";

const ChartView = lazy(() => import("./ChartView"));
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function lines(value: unknown, separator = "") {
  return typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value.filter((v) => typeof v === "string").join(separator)
      : "";
}
function Output({ output }: { output: unknown }) {
  const item = record(output);
  const data = record(item.data);
  const chart = Object.keys(data).find((key) =>
    /^application\/vnd\.vega(-lite)?\.v\d+\+json$/.test(key),
  );
  if (chart)
    return (
      <div className="h-80">
        <ChartView
          text={JSON.stringify(data[chart])}
          lite={chart.includes("lite")}
        />
      </div>
    );
  for (const mime of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
    const encoded = lines(data[mime]).replace(/\s/g, "");
    if (encoded)
      return (
        <img
          className="max-w-full"
          loading="lazy"
          alt="Notebook output"
          src={"data:" + mime + ";base64," + encoded}
        />
      );
  }
  if (data["image/svg+xml"])
    return <SvgPreview source={lines(data["image/svg+xml"])} />;
  if (data["text/html"])
    return (
      <div className="h-64">
        <PreviewFrame
          mode="static"
          html={lines(data["text/html"])}
          title="Saved HTML output"
        />
      </div>
    );
  if (data["text/markdown"])
    return <AgentMarkdown text={lines(data["text/markdown"])} />;
  const text =
    lines(item.text) ||
    lines(item.traceback, "\n") ||
    lines(item.evalue) ||
    lines(data["text/plain"]) ||
    "No supported output.";
  return (
    <pre className={item.output_type === "error" ? "text-state-danger" : ""}>
      {text.replace(/\x1b\[[0-9;]*m/g, "")}
    </pre>
  );
}

function Cell({ cell }: { cell: unknown }) {
  const { cell_type, source, outputs, execution_count } = record(cell);
  const [count, show] = useState(10);
  if (cell_type === "markdown")
    return (
      <div className="p-3">
        <AgentMarkdown text={lines(source)} />
      </div>
    );
  return (
    <section className="overflow-hidden rounded-md border border-stroke font-mono text-xs leading-5">
      <div className="flex gap-3 bg-content/5 p-3">
        <span className="text-content-muted">
          [{typeof execution_count === "number" ? execution_count : " "}]
        </span>
        <pre className="min-w-0 flex-1 overflow-auto">{lines(source)}</pre>
      </div>
      {Array.isArray(outputs) &&
        outputs.slice(0, count).map((item, index) => (
          <div key={index} className="overflow-auto border-t border-stroke p-3">
            <Output output={item} />
          </div>
        ))}
      {Array.isArray(outputs) && outputs.length > count && (
        <button className="p-2 text-accent" onClick={() => show(count + 10)}>
          Show more outputs
        </button>
      )}
    </section>
  );
}

export default function Notebook({ value }: { value: unknown }) {
  const cells = record(value).cells;
  const [limit, setLimit] = useState(40);
  if (!Array.isArray(cells))
    return (
      <p role="alert" className="p-4 text-sm">
        This notebook has no valid cell list.
      </p>
    );
  return (
    <div className="h-full space-y-3 overflow-auto p-4">
      <p className="text-xs text-content-muted">
        {cells.length} cells · Saved outputs · Read only
      </p>
      {cells.slice(0, limit).map((cell, i) => (
        <Cell key={i} cell={cell} />
      ))}
      {cells.length > limit && (
        <button
          className="text-sm text-accent"
          onClick={() => setLimit(limit + 40)}
        >
          Show more cells
        </button>
      )}
    </div>
  );
}
