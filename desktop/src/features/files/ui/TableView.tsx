import Papa from "papaparse";
import { useMemo, useState, useRef, useDeferredValue } from "react";

const rowHeight = 30;
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
export function parseTable(text: string, delimiter: string) {
  const rows: string[][] = [];
  let truncated = false;
  let error = "";
  let columns = 0;
  let cells = 0;
  Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: true,
    step(result, parser) {
      if (result.errors.length) {
        error = result.errors[0].message;
        parser.abort();
        return;
      }
      if (rows.length >= 100001 || cells >= 500000) {
        truncated = true;
        parser.abort();
        return;
      }
      if (result.data.length > 100) truncated = true;
      const row = result.data.slice(0, 100);
      columns = Math.max(columns, row.length);
      cells += row.length;
      rows.push(row);
    },
  });
  const first = rows.shift() ?? [];
  const headers = Array.from(
    { length: columns },
    (_, i) => first[i] || "Column " + (i + 1),
  );
  return { rows, headers, error, truncated };
}

export default function TableView({
  text,
  path,
}: {
  text: string;
  path: string;
}) {
  const delimiter = /\.tsv$/i.test(path) ? "\t" : ",";
  const { rows, headers, error, truncated } = useMemo(
    () => parseTable(text, delimiter),
    [text, delimiter],
  );
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim().toLowerCase());
  const [sort, setSort] = useState({ column: -1, order: 1 });
  const [top, setTop] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const reset = () => {
    if (viewport.current) viewport.current.scrollTop = 0;
    setTop(0);
  };
  const shown = useMemo(() => {
    const matches = query
      ? rows.filter((row) =>
          row.some((value) => value.toLowerCase().includes(query)),
        )
      : rows;
    const c = sort.column;
    if (c < 0) return matches;
    return [...matches].sort((a, b) => {
      const x = a[c] ?? "",
        y = b[c] ?? "";
      return (
        sort.order *
        (x.trim() && y.trim() && Number.isFinite(+x) && Number.isFinite(+y)
          ? +x - +y
          : collator.compare(x, y))
      );
    });
  }, [rows, query, sort]);
  const start = Math.max(
    0,
    Math.min(shown.length - 1, Math.floor(top / rowHeight) - 10),
  );
  const end = Math.min(shown.length, start + 100);
  if (error || !headers.length)
    return (
      <p role="alert" className="p-4 text-sm">
        {error || "No data to display."}
      </p>
    );
  return (
    <div className="flex h-full flex-col text-xs">
      <div className="flex flex-wrap items-center gap-2 border-b border-stroke p-2">
        <input
          type="search"
          aria-label="Filter rows"
          className="min-w-0 flex-1 rounded border border-stroke bg-content/5 px-2 py-1.5"
          placeholder="Filter rows…"
          value={search}
          onChange={(e) => {
            reset();
            setSearch(e.target.value);
          }}
        />
        <span className="tabular-nums text-content-muted">
          {shown.length} / {rows.length} rows · {headers.length} columns
        </span>
      </div>
      {truncated && (
        <p className="p-2 text-warn-fg">
          Preview limited to the first 100,000 rows, 100 columns and 500,000
          cells.
        </p>
      )}
      <div
        className="min-h-0 flex-1 overflow-auto"
        tabIndex={0}
        ref={viewport}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      >
        <table
          className="w-full table-fixed border-separate border-spacing-0 text-left tabular-nums"
          style={{ minWidth: headers.length * 150 }}
          aria-rowcount={shown.length + 1}
        >
          <thead className="sticky top-0 z-10 bg-background-base">
            <tr>
              {headers.map((name, i) => (
                <th
                  key={i}
                  aria-sort={
                    sort.column === i
                      ? sort.order === 1
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                  className="border-b border-r border-stroke font-medium"
                >
                  <button
                    title={name}
                    className="block w-full truncate bg-content/5 px-3 py-2 text-left hover:bg-content/10"
                    onClick={() => {
                      reset();
                      setSort({
                        column: i,
                        order: sort.column === i ? -sort.order : 1,
                      });
                    }}
                  >
                    {name}{" "}
                    {sort.column === i ? (sort.order === 1 ? "↑" : "↓") : "↕"}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr aria-hidden>
              <td
                colSpan={headers.length}
                style={{ height: start * rowHeight }}
              />
            </tr>
            {shown.slice(start, end).map((row, index) => (
              <tr
                key={start + index}
                aria-rowindex={start + index + 2}
                className="hover:bg-accent/10"
              >
                {headers.map((_, i) => (
                  <td
                    key={i}
                    title={row[i]}
                    style={{ height: rowHeight }}
                    className="truncate border-b border-r border-stroke px-3"
                  >
                    {row[i]}
                  </td>
                ))}
              </tr>
            ))}
            <tr aria-hidden>
              <td
                colSpan={headers.length}
                style={{ height: (shown.length - end) * rowHeight }}
              />
            </tr>
          </tbody>
        </table>
        {!shown.length && <p className="p-4">No matching rows</p>}
      </div>
    </div>
  );
}
