import { useMemo, useState } from "react";
import "../styles/teammates.css";
import { copyText } from "../../../platform/tauri/clipboard";

export type CrewTableData = {
  readonly title?: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
};

export function parseCsvTable(raw: string): CrewTableData | null {
  const lines = raw
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const splitLine = (line: string) =>
    line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
  const columns = splitLine(lines[0]!);
  const rows = lines.slice(1).map(splitLine);
  return { columns, rows };
}

export function extractCsvTables(text: string): readonly CrewTableData[] {
  const out: CrewTableData[] = [];
  const regex = /```(?:csv|table)\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const parsed = parseCsvTable(match[1] ?? "");
    if (parsed) out.push(parsed);
  }
  return out;
}

export function CrewDataTable({ data }: { readonly data: CrewTableData }) {
  const [filter, setFilter] = useState("");
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const visibleRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? data.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : [...data.rows];
    if (sortCol === null) return filtered;
    return [...filtered].sort((a, b) => {
      const av = a[sortCol] ?? "";
      const bv = b[sortCol] ?? "";
      const an = Number(av);
      const bn = Number(bv);
      const cmp =
        Number.isFinite(an) && Number.isFinite(bn) && av !== "" && bv !== ""
          ? an - bn
          : av.localeCompare(bv);
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [data.rows, filter, sortCol, sortDir]);

  const toggleSort = (colIdx: number) => {
    if (sortCol === colIdx) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(colIdx);
      setSortDir("asc");
    }
  };

  const csvExport = () => {
    const csv = [data.columns, ...visibleRows]
      .map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(","))
      .join("\n");
    void copyText(csv).catch(() => {});
  };

  return (
    <div
      className="my-2 overflow-hidden rounded-xl border border-[var(--tm-border)] bg-content/[0.025]"
      data-crew-data-table
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--tm-border)] px-3 py-1.5">
        <span className="text-[11.5px] font-semibold text-content">
          {data.title || `Table (${visibleRows.length} rows)`}
        </span>
        <div className="flex items-center gap-1.5">
          <input
            aria-label="Filter table rows"
            className="h-6 rounded-md border border-[var(--tm-border)] bg-surface px-2 text-[11px] text-content"
            placeholder="Filter…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button
            type="button"
            className="rounded px-2 py-0.5 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
            onClick={csvExport}
          >
            Copy CSV
          </button>
        </div>
      </div>
      <div className="max-h-64 overflow-auto">
        <table className="w-full border-collapse text-left text-[12px]">
          <thead>
            <tr className="border-b border-[var(--tm-border)] bg-content/[0.03]">
              {data.columns.map((col, idx) => (
                <th
                  key={idx}
                  aria-sort={
                    sortCol === idx
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                  className="px-2.5 py-1.5 font-semibold text-content"
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-left hover:underline"
                    onClick={() => toggleSort(idx)}
                  >
                    {col}
                    {sortCol === idx ? (sortDir === "asc" ? "↑" : "↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, rIdx) => (
              <tr
                key={rIdx}
                className="border-b border-[var(--tm-border)]/50 last:border-b-0 hover:bg-content/[0.03]"
              >
                {data.columns.map((_, cIdx) => (
                  <td key={cIdx} className="px-2.5 py-1.5 text-content/85">
                    {row[cIdx] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
