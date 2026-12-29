import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { copyText } from "../../../platform/tauri/clipboard";

export type SharedTableColumn = {
  readonly key: string;
  readonly label: string;
  readonly type: "text" | "number" | "status" | "date" | "teammate";
};

export type SharedTableRow = {
  readonly rowId: string;
  readonly tableId: string;
  readonly data: Record<string, string>;
  readonly updatedBy: string;
  readonly updatedAt: number;
};

type SharedTableMeta = {
  readonly tableId: string;
  readonly name: string;
  readonly schemaJson: string;
  readonly updatedAt: number;
};

type SqliteRowRecord = {
  readonly rowId: string;
  readonly tableId: string;
  readonly dataJson: string;
  readonly updatedBy: string;
  readonly updatedAt: number;
};

const DEFAULT_COLUMNS: readonly SharedTableColumn[] = [
  { key: "item", label: "Item", type: "text" },
  { key: "owner", label: "Teammate", type: "teammate" },
  { key: "status", label: "Status", type: "status" },
  { key: "due", label: "Target Date", type: "date" },
];

const DEFAULT_TABLE_ID = "tbl-release";
const LOCAL_ROWS_PREFIX = "vibegrid:crew-shared-table-rows:v1:";

export function CrewSharedTablesView({
  initialRows,
}: {
  readonly initialRows?: readonly SharedTableRow[];
}) {
  const [tables, setTables] = useState<SharedTableMeta[]>([
    {
      tableId: DEFAULT_TABLE_ID,
      name: "Shared Checklist",
      schemaJson: JSON.stringify(DEFAULT_COLUMNS),
      updatedAt: 0,
    },
  ]);
  const [activeTableId, setActiveTableId] = useState(DEFAULT_TABLE_ID);
  const [tableName, setTableName] = useState("Shared Checklist");
  const [sort,setSort]=useState<{key:string;dir:number}|null>(null);
  const [filter, setFilter] = useState("");
  const [rows, setRows] = useState<SharedTableRow[]>(() => {
    if (initialRows) return [...initialRows];
    try {
      const raw = localStorage.getItem(`${LOCAL_ROWS_PREFIX}${DEFAULT_TABLE_ID}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as SharedTableRow[];
      }
    } catch {
    }
    return [];
  });
  const pendingTimers = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (initialRows || !isTauri()) return;
    let cancelled = false;
    void invoke<SharedTableMeta[]>("teammates_tables_list")
      .then((list) => {
        if (cancelled || !Array.isArray(list) || list.length === 0) return;
        setTables(list);
        setActiveTableId(list[0]!.tableId);
        setTableName(list[0]!.name);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialRows]);

  useEffect(() => {
    if (initialRows) return;
    if (!isTauri()) {
      try {
        const raw = localStorage.getItem(`${LOCAL_ROWS_PREFIX}${activeTableId}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            setRows(parsed as SharedTableRow[]);
            return;
          }
        }
      } catch {
      }
      setRows([]);
      return;
    }
    let cancelled = false;
    void invoke<SqliteRowRecord[]>("teammates_tables_rows_list", {
      tableId: activeTableId,
    })
      .then((loaded) => {
        if (cancelled || !Array.isArray(loaded)) return;
        const parsed: SharedTableRow[] = loaded.map((r) => {
          let data: Record<string, string> = {};
          try {
            data = JSON.parse(r.dataJson) as Record<string, string>;
          } catch {
          }
          return {
            rowId: r.rowId,
            tableId: r.tableId,
            data,
            updatedBy: r.updatedBy,
            updatedAt: r.updatedAt,
          };
        });
        setRows(parsed);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTableId, initialRows]);

  useEffect(() => {
    try {
      localStorage.setItem(`${LOCAL_ROWS_PREFIX}${activeTableId}`, JSON.stringify(rows));
    } catch {
    }
  }, [activeTableId, rows]);

  useEffect(() => {
    return () => {
      for (const id of pendingTimers.current.values()) window.clearTimeout(id);
      pendingTimers.current.clear();
    };
  }, []);

  const persistTableMeta = (meta: SharedTableMeta) => {
    if (!isTauri()) return;
    void invoke("teammates_tables_upsert", { table: meta }).catch(() => {});
  };

  const createNewTable = () => {
    const id = `tbl-${Date.now().toString(36)}`;
    const meta: SharedTableMeta = {
      tableId: id,
      name: `Table ${tables.length + 1}`,
      schemaJson: JSON.stringify(DEFAULT_COLUMNS),
      updatedAt: Date.now(),
    };
    setTables((prev) => [...prev, meta]);
    setActiveTableId(id);
    setTableName(meta.name);
    setRows([]);
    persistTableMeta(meta);
  };

  const persistRow = (row: SharedTableRow) => {
    if (!isTauri()) return;
    void invoke("teammates_tables_row_upsert", {
      row: {
        rowId: row.rowId,
        tableId: row.tableId,
        dataJson: JSON.stringify(row.data),
        updatedBy: row.updatedBy,
        updatedAt: row.updatedAt,
      },
    }).catch(() => {});
  };

  const addRow = () => {
    const row: SharedTableRow = {
      rowId: `r-${Date.now().toString(36)}`,
      tableId: activeTableId,
      data: { item: "", owner: "Lead", status: "Todo", due: "" },
      updatedBy: "You",
      updatedAt: Date.now(),
    };
    setRows((prev) => [row, ...prev]);
    persistRow(row);
  };

  const updateCell = (rowId: string, key: string, value: string) => {
    const existing = rows.find((r) => r.rowId === rowId);
    if (!existing) return;
    const nextRow: SharedTableRow = {
      ...existing,
      data: { ...existing.data, [key]: value },
      updatedBy: "You",
      updatedAt: Date.now(),
    };
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? nextRow : r)));
    const prevTimer = pendingTimers.current.get(rowId);
    if (prevTimer) window.clearTimeout(prevTimer);
    pendingTimers.current.set(
      rowId,
      window.setTimeout(() => {
        pendingTimers.current.delete(rowId);
        persistRow(nextRow);
      }, 300),
    );
  };

  const deleteRow = (rowId: string) => {
    setRows((prev) => prev.filter((r) => r.rowId !== rowId));
    if (isTauri()) {
      void invoke("teammates_tables_row_delete", { rowId }).catch(() => {});
    }
  };

  const visible = rows.filter((r) =>
    !filter.trim()
      ? true
      : Object.values(r.data).some((v) => v.toLowerCase().includes(filter.trim().toLowerCase())),
  );

  if(sort)visible.sort((a,b)=>sort.dir*(a.data[sort.key]??"").localeCompare(b.data[sort.key]??"",undefined,{numeric:true}));
  const exportCsv = () => {
    const header = DEFAULT_COLUMNS.map((c) => c.label).join(",");
    const body = visible
      .map((r) =>
        DEFAULT_COLUMNS.map((c) => `"${(r.data[c.key] ?? "").replace(/"/g, '""')}"`).join(","),
      )
      .join("\n");
    void copyText(`${header}\n${body}`).catch(() => {});
  };

  return (
    <section className="tm-hq-panel flex flex-col gap-3" data-crew-shared-tables>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Select shared table"
            className="tm-select"
            value={activeTableId}
            onChange={(e) => {
              const id = e.target.value;
              setActiveTableId(id);
              const found = tables.find((t) => t.tableId === id);
              if (found) setTableName(found.name);
            }}
          >
            {tables.map((t) => (
              <option key={t.tableId} value={t.tableId}>
                {t.name}
              </option>
            ))}
          </select>
          <input
            aria-label="Shared table name"
            className="tm-input w-44 font-semibold"
            value={tableName}
            onChange={(e) => {
              const name = e.target.value;
              setTableName(name);
              setTables((prev) =>
                prev.map((t) => (t.tableId === activeTableId ? { ...t, name } : t)),
              );
            }}
            onBlur={() => {
              const cur = tables.find((t) => t.tableId === activeTableId);
              if (cur) {
                persistTableMeta({ ...cur, name: tableName.trim() || cur.name, updatedAt: Date.now() });
              }
            }}
          />
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={createNewTable}
          >
            + New table
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            aria-label="Filter shared table"
            className="tm-input w-40"
            placeholder="Filter rows…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={exportCsv}>
            Copy CSV
          </button>
          <button className="tm-btn tm-btn--sm tm-btn--ghost" type="button" onClick={()=>void copyText(JSON.stringify(visible.map(r=>r.data),null,2)).catch(()=>{})}>Copy JSON</button>
          <button type="button" className="tm-btn tm-btn--sm tm-btn--primary" onClick={addRow}>
            + Add row
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="m-0 py-6 text-center text-[12px] text-content-muted">
          No rows yet. Add a row to share structured checklists and status with your Crew.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--tm-border)]">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[var(--tm-border)] bg-content/[0.03]">
                {DEFAULT_COLUMNS.map((c) => (
                  <th key={c.key} className="px-2.5 py-2 font-semibold text-content">
                    <button type="button" onClick={()=>setSort({key:c.key,dir:sort?.key===c.key?-sort.dir:1})}>{c.label}{sort?.key===c.key?(sort.dir===1?" ↑":" ↓"):""}</button>
                  </th>
                ))}
                <th className="w-16 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.rowId} className="border-b border-[var(--tm-border)]/50 last:border-b-0">
                  {DEFAULT_COLUMNS.map((col) => (
                    <td key={col.key} className="px-2 py-1.5">
                      <input
                        aria-label={`${col.label} for ${row.rowId}`}
                        className="w-full rounded bg-transparent px-1.5 py-1 text-content focus:bg-content/[0.06] focus-visible:outline-2 focus-visible:outline-ring"
                        value={row.data[col.key] ?? ""}
                        onChange={(e) => updateCell(row.rowId, col.key, e.target.value)}
                      />
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      className="text-[11px] text-content-muted hover:text-danger-fg"
                      onClick={() => deleteRow(row.rowId)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
