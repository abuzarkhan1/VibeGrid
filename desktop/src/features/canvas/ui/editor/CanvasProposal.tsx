import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Modal } from "../../../../shared/ui/Modal";
import { CanvasFramePreview } from "../CanvasFramePreview";
import type { DesignFrame, DesignLayerEdit } from "../../model/types";
import { pushCanvasToast } from "./canvasToasts";
import { useSteps } from "../../model/canvasStudioStore";

type Proposal = {
  id: string;
  workId: string;
  pageId: string;
  before?: DesignFrame;
  after: DesignFrame;
  operations?: DesignLayerEdit[];
};

export function CanvasProposal({
  workId,
  pageId,
  retry,
}: {
  workId: string;
  pageId: string;
  retry: (text: string) => void;
}) {
  const [pending, set] = useState<Proposal[]>([]);

  const [dismissed, dismiss] = useState("");
  const steps = useSteps(workId, pageId);
  const latest = steps[0];
  useEffect(() => {
    if (!isTauri()) return;
    const listeners = [
      listen<Proposal>("vibegrid:canvas-review", ({ payload }) => {
        if (payload.workId === workId && payload.pageId === pageId)
          set((old) => [...old, payload]);
      }),
      listen<string>("vibegrid:canvas-review-ended", ({ payload }) =>
        set((old) => old.filter((x) => x.id !== payload)),
      ),
    ];
    return () => {
      for (const sub of listeners)
        void sub.then((off) => off()).catch(() => {});
    };
  }, [workId, pageId]);
  const item = pending[0];
  if (!item) {
    if (latest?.phase !== "Failed" || dismissed === latest.id) return null;
    return (
      <div
        role="alert"
        className="absolute top-16 left-1/2 -translate-x-1/2 z-30 flex max-w-full items-center gap-3 rounded-xl border border-stroke bg-surface p-3 text-ui-sm shadow-raised"
      >
        <span className="truncate">{latest.title} failed</span>
        <button
          className="text-accent"
          onClick={() => {
            dismiss(latest.id);
            retry(
              "Inspect the current canvas " +
                workId +
                " page " +
                pageId +
                " and retry only the failed group " +
                latest.title +
                " on " +
                (latest.frameId ?? "this page") +
                ". Preserve completed work.",
            );
          }}
        >
          Retry
        </button>
        <button onClick={() => dismiss(latest.id)}>Dismiss</button>
      </div>
    );
  }
  return (
    <Review
      key={item.id}
      item={item}
      done={() => set((old) => old.filter((x) => x.id !== item.id))}
    />
  );
}

function describeEdit(edit: DesignLayerEdit, frame?: DesignFrame) {
  const id =
    "layerId" in edit
      ? edit.layerId
      : "parentId" in edit
        ? edit.parentId
        : undefined;
  const node = frame?.layers.nodes.find((n) => n.id === id);
  const label =
    node?.type === "element"
      ? node.attributes?.["data-name"] || node.tag
      : node?.text || id || "Screen";
  const detail =
    "styles" in edit
      ? Object.entries(edit.styles)
          .map(([key, v]) => key + " → " + (v ?? "reset"))
          .join(", ")
      : "attributes" in edit
        ? Object.keys(edit.attributes).join(", ")
        : edit.op === "set_text"
          ? edit.text
          : "";
  return [edit.op.replace(/_/g, " "), label, detail]
    .filter(Boolean)
    .join(" · ");
}

function Review({ item, done }: { item: Proposal; done: () => void }) {
  const { workId, operations = [] } = item;
  const [busy, wait] = useState(false);
  const [selected, select] = useState(() => operations.map((_, i) => i));
  const [preview, show] = useState<DesignFrame | undefined>(item.after);
  const [error, fail] = useState("");
  const partial = selected.length !== operations.length;
  useEffect(() => {
    if (!partial || !selected.length || !item.before) return;
    let active = true;
    void invoke<DesignFrame>("canvas_preview_edits", {
      frame: item.before,
      operations: selected.map((i) => operations[i]),
    })
      .then((frame) => {
        if (active) show(frame);
      })
      .catch(() => {
        if (active)
          fail("These edits depend on another change. Adjust the selection.");
      });
    return () => {
      active = false;
    };
  }, [item, selected, partial]);
  const toggle = (index: number) => {
    const next = operations
      .map((_, i) => i)
      .filter((i) =>
        i === index ? !selected.includes(i) : selected.includes(i),
      );
    select(next);
    fail("");
    show(
      next.length === operations.length
        ? item.after
        : !next.length
          ? item.before
          : undefined,
    );
  };
  const decide = async (accept: boolean) => {
    if (busy) return;
    wait(true);
    try {
      await invoke("canvas_decide", {
        id: item.id,
        accept,
        ...(accept && partial ? { selected } : {}),
      });
      done();
    } catch (error) {
      pushCanvasToast(String(error), "error");
    } finally {
      wait(false);
    }
  };
  return (
    <Modal
      title="Review AI edit"
      size="lg"
      fitViewport
      onClose={() => void decide(false)}
    >
      <div className="space-y-4 p-4 text-ui">
        <div className="truncate font-medium">{item.after.title}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {[item.before, preview].map((frame, i) => (
            <section
              key={i}
              className="min-w-0 rounded-xl border border-stroke p-3"
            >
              <h3 className="mb-2 text-content-muted">
                {i ? "Proposed" : "Current"}
              </h3>
              {frame ? (
                <CanvasFramePreview
                  frame={frame}
                  workId={workId}
                  fitHeight={350}
                />
              ) : (
                <p>{i ? error || "Updating preview…" : "New screen"}</p>
              )}
            </section>
          ))}
        </div>
        {operations.length > 0 && (
          <fieldset
            className="max-h-36 overflow-auto rounded-xl border border-stroke p-2"
            disabled={busy}
          >
            <legend className="px-2 text-ui-sm text-content-muted">
              Changes · {selected.length} of {operations.length}
            </legend>
            {operations.map((op, i) => {
              const label = describeEdit(op, item.before);
              return (
                <label
                  key={i}
                  className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-selection"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(i)}
                    onChange={() => toggle(i)}
                  />
                  <span title={label} className="truncate">
                    {label}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
        <div className="flex items-center justify-end gap-3">
          <small className="mr-auto text-content-muted">
            Unanswered edits expire after 60 seconds.
          </small>
          <button
            disabled={busy}
            onClick={() => void decide(false)}
            className="rounded-lg border border-stroke px-3 py-2"
          >
            Reject
          </button>
          <button
            disabled={busy || !preview || (partial && !selected.length)}
            onClick={() => void decide(true)}
            className="rounded-lg bg-accent px-3 py-2 text-accent-foreground"
          >
            {partial ? "Accept selected" : "Accept edit"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
