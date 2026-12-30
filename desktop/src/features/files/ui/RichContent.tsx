import { lazy, Suspense, useMemo, useState } from "react";
import { richKind } from "../model/richPreview";
import { HtmlView } from "./PreviewFrame";
const TableView = lazy(() => import("./TableView"));
const Notebook = lazy(() => import("./Notebook"));
const ChartView = lazy(() => import("./ChartView"));

function Tree({
  value,
  label,
  depth = 0,
}: {
  value: unknown;
  label: string;
  depth?: number;
}) {
  const [open, setOpen] = useState(depth === 0);
  const [limit, more] = useState(100);
  if (!value || typeof value !== "object")
    return (
      <div>
        <span className="text-content-muted">{label} </span>
        {JSON.stringify(value)}
      </div>
    );
  const keys = Object.keys(value);
  return (
    <div>
      <button
        aria-expanded={open}
        className="rounded px-1 text-left hover:bg-content/10"
        onClick={() => setOpen(!open)}
      >
        {open ? "▾" : "▸"} {label}{" "}
        <span className="text-content-muted">
          {Array.isArray(value) ? "Array" : "Object"} ({keys.length})
        </span>
      </button>
      {open && (
        <div className="ml-2 border-l border-stroke pl-4">
          {keys.slice(0, limit).map((key) => (
            <Tree
              key={key}
              label={key}
              value={(value as Record<string, unknown>)[key]}
              depth={depth + 1}
            />
          ))}
          {keys.length > limit && (
            <button className="text-accent" onClick={() => more(limit + 100)}>
              Show more
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function RichContent({
  path,
  text,
}: {
  path: string;
  text: string;
}) {
  const kind = richKind(path);
  const parsed = useMemo(() => {
    if (kind === "html" || kind === "table") return;
    try {
      return { value: JSON.parse(text) };
    } catch {
      return { error: "Invalid JSON. Check the source for syntax errors." };
    }
  }, [text, kind]);
  if (parsed?.error)
    return (
      <p role="alert" className="p-4 text-sm">
        {parsed.error}
      </p>
    );
  const value = parsed?.value;
  const schema = typeof value?.$schema === "string" ? value.$schema : "";
  return (
    <Suspense
      fallback={
        <p role="status" className="p-3 text-sm">
          Loading preview…
        </p>
      }
    >
      {kind === "html" ? (
        <HtmlView html={text} />
      ) : kind === "table" ? (
        <TableView text={text} path={path} />
      ) : kind === "notebook" ? (
        <Notebook value={value} />
      ) : kind === "chart" ||
        /vega\.github\.io\/schema\/vega(-lite)?\//.test(schema) ? (
        <ChartView
          text={text}
          lite={
            schema ? schema.includes("vega-lite") : !/\.vega\.json$/i.test(path)
          }
        />
      ) : (
        <div className="h-full overflow-auto break-all p-4 font-mono text-xs leading-6">
          <Tree label="Root" value={value} />
        </div>
      )}
    </Suspense>
  );
}
