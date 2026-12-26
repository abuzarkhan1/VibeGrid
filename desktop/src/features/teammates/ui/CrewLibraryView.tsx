import { useEffect, useState } from "react";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import type { TeammateTask } from "../model/types";

type StorageSummary = {
  readonly totalBytes: number;
  readonly fileCount: number;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CrewLibraryView({
  tasks,
  onOpenTask,
}: {
  readonly tasks: readonly TeammateTask[];
  readonly onOpenTask: (teammateId: string, taskId: string) => void;
}) {
  const [layout, setLayout] = useState<"mosaic" | "list">("mosaic");
  const [storage, setStorage] = useState<StorageSummary>({ totalBytes: 0, fileCount: 0 });
  const [retentionDays, setRetentionDays] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("vibegrid:crew-library-retention-days"));
      return saved === 7 || saved === 30 || saved === 90 ? saved : 30;
    } catch {
      return 30;
    }
  });
  const [pruneNotice, setPruneNotice] = useState<string | null>(null);

  const refreshStorage = () => {
    if (!isTauri()) return;
    void invoke<StorageSummary>("teammates_library_storage_summary")
      .then((s) => {
        if (s && typeof s.totalBytes === "number") setStorage(s);
      })
      .catch(() => {});
  };

  useEffect(() => {
    refreshStorage();
  }, []);

  const proofs = tasks.flatMap((task) =>
    (task.progress?.visualProof ?? []).map((item) => ({
      ...item,
      taskId: task.taskId,
      teammateId: task.teammateId,
      taskTitle: task.title,
    })),
  );

  return (
    <section className="tm-hq-panel flex flex-col gap-3" data-crew-library-view>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-content">Crew Library & Storage</div>
          <div className="text-[11.5px] text-content-muted">
            {proofs.length} visual proofs · {storage.fileCount} files ({formatBytes(storage.totalBytes)})
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Artifact retention policy"
            className="tm-select"
            value={retentionDays}
            onChange={(e) => {
              const days = Number(e.target.value);
              setRetentionDays(days);
              try {
                localStorage.setItem("vibegrid:crew-library-retention-days", String(days));
              } catch {
              }
            }}
          >
            <option value={7}>Keep 7 days</option>
            <option value={30}>Keep 30 days</option>
            <option value={90}>Keep 90 days</option>
          </select>
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={() => {
              if (!isTauri()) {
                setPruneNotice(`Retention set to ${retentionDays} days.`);
                return;
              }
              void invoke<number>("teammates_library_prune_old", { retentionDays })
                .then((removed) => {
                  setPruneNotice(`Pruned ${removed} expired file(s) older than ${retentionDays}d.`);
                  refreshStorage();
                })
                .catch(() => {});
            }}
          >
            Prune old
          </button>
          <button
            type="button"
            className={`tm-btn tm-btn--sm ${layout === "mosaic" ? "tm-btn--primary" : "tm-btn--ghost"}`}
            onClick={() => setLayout("mosaic")}
          >
            Mosaic
          </button>
          <button
            type="button"
            className={`tm-btn tm-btn--sm ${layout === "list" ? "tm-btn--primary" : "tm-btn--ghost"}`}
            onClick={() => setLayout("list")}
          >
            List
          </button>
        </div>
      </div>

      {pruneNotice ? (
        <div className="text-[11.5px] text-content-muted" role="status">
          {pruneNotice}
        </div>
      ) : null}

      {proofs.length === 0 ? (
        <p className="m-0 py-6 text-center text-[12px] text-content-muted">
          Screenshots, visual diffs, and generated artifacts attached by teammates will appear here.
        </p>
      ) : layout === "mosaic" ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {proofs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenTask(item.teammateId, item.taskId)}
              className="overflow-hidden rounded-xl border border-[var(--tm-border)] bg-content/[0.03] text-left transition-transform hover:scale-[1.01]"
            >
              <img
                src={convertFileSrc(item.path)}
                alt={item.label}
                className="h-28 w-full object-cover"
              />
              <div className="p-2">
                <div className="truncate text-[12px] font-medium text-content">{item.label}</div>
                <div className="truncate text-[10.5px] text-content-muted">{item.taskTitle}</div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {proofs.map((item) => (
            <li key={item.id} className="tm-hq-row">
              <span className="tm-chip">{item.kind}</span>
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{item.label}</span>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost"
                onClick={() => onOpenTask(item.teammateId, item.taskId)}
              >
                Open task
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
