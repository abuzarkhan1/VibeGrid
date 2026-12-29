import { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  readTextFile,
  writeTextFile,
  pickFiles,
  statFiles,
} from "../../../../platform/tauri/fs";
import {
  openBrowserPaneSurface,
  closeBrowserPaneSurface,
  setBrowserBounds,
} from "../../../../platform/tauri/browser";
import { captureLocal, localApp } from "../../model/canvasLocal";
import { newCanvasId } from "../../model/canvasIds";
import {
  framework,
  projectPatch,
  stylePatch,
  rangeFor,
  componentMarkup,
  importMarkup,
} from "../../model/canvasProject";
import type { DesignFrame } from "../../model/types";
import { CanvasFramePreview } from "../CanvasFramePreview";
import { canvasFrameToCanvas } from "../../export/canvasExport";
import { canvasAssetUrl } from "../../model/canvasApi";

type FileRef = { path: string; source: string; kind: string };
type Draft = Awaited<ReturnType<typeof importMarkup>>;
export function CanvasProject({
  sync,
  workId,
  frame,
  layerId,
  frames,
  change,
  ask,
  disabled,
}: {
  sync: import("./useCanvasSync").CanvasSync;
  workId: string;
  frame?: DesignFrame;
  layerId?: string;
  frames: DesignFrame[];
  change: (name: string, frames: DesignFrame[]) => Promise<void>;
  ask: (text: string) => void;
  disabled: boolean;
}) {
  const [automatic, enableSync] = useState(false);
  const [file, link] = useState<FileRef>();
  const [draft, stage] = useState<Draft>();
  const [busy, wait] = useState(false);
  const [status, tell] = useState("");
  const [stale, mark] = useState(false);
  const [undo, remember] = useState<{
    path: string;
    before: string;
    after: string;
  }>();
  const [patch, review] = useState<
    ReturnType<typeof projectPatch> & {
      start: number;
      frame: DesignFrame;
      stylesOnly?: boolean;
    }
  >();
  useEffect(() => {
    review(undefined);
    enableSync(false);
  }, [layerId, frame?.id, frame?.revision]);
  const source = useRef<HTMLTextAreaElement>(null);
  // EXTERNAL(WebKit): a default selection scheduled in requestAnimationFrame can
  // fire after the user has already selected another range and overwrite it, so
  // the pending range is applied in a layout effect as the linked source commits.
  const pendingSelection = useRef<[number, number] | undefined>(undefined);
  useLayoutEffect(() => {
    const range = pendingSelection.current;
    if (!range) return;
    pendingSelection.current = undefined;
    source.current?.setSelectionRange(...range);
  }, [file]);
  const [url, input] = useState("http://localhost:3000");
  const liveUrl = useRef("");
  const [live, open] = useState("");
  const [pane, setPane] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const [split, compareLive] = useState(true);
  const [watch, follow] = useState(false);
  const [diff, displayDiff] = useState("");
  const [shot, image] = useState("");
  useEffect(() => {
    displayDiff("");
    tell("");
  }, [frame?.id, frame?.revision]);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    wait(true);
    tell("");
    try {
      await fn();
    } catch (e) {
      tell(String(e));
    } finally {
      wait(false);
    }
  };
  useEffect(() => {
    if (!live || !viewport.current) return;
    const el = viewport.current,
      id = newCanvasId("canvas-preview");
    let done = false;
    const rect = () => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    };
    const resize = () => void setBrowserBounds(id, rect()).catch(() => {});
    const observer = new ResizeObserver(resize);
    void openBrowserPaneSurface(id, null, live, rect())
      .then(() => {
        if (done) {
          void closeBrowserPaneSurface(id).catch(() => {});
          return;
        }
        setPane(id);
        observer.observe(el);
        window.addEventListener("resize", resize);
        window.addEventListener("scroll", resize, true);
      })
      .catch((e) => {
        if (!done) {
          tell(String(e));
          open("");
        }
      });
    return () => {
      done = true;
      setPane("");
      observer.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", resize, true);
      void closeBrowserPaneSurface(id).catch(() => {});
    };
  }, [live]);
  useEffect(() => {
    if (!file || sync.binding || busy) return;
    let alive = true,
      mtime: number | undefined,
      checking = false;
    async function check() {
      if (!file || checking) return;
      checking = true;
      try {
        const current = (await statFiles([file.path]))[0]?.mtimeMs;
        if (current !== mtime) {
          const text = await readTextFile(file.path);
          if (alive && text !== file.source) {
            mark(true);
            review(undefined);
            stage(undefined);
            if (watch) {
              const range = rangeFor(text, file.kind);
              if (range[0] === range[1]) {
                tell("Source changed. Select the new markup manually.");
                return;
              }
              const next = await importMarkup(
                text.slice(...range),
                file.kind,
                key,
                frames,
                frame?.width,
                frame?.height,
              );
              if (!alive) return;
              pendingSelection.current = range;
              link({ ...file, source: text });
              mark(false);
              image("");
              stage(next);
              tell("Updated source preview · review before replacing");
            }
          }
          mtime = current ?? undefined;
        }
      } catch {
        if (alive) mark(true);
      } finally {
        checking = false;
      }
    }
    void check();
    const timer = setInterval(check, 1600);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [file, watch, frame?.id, frame?.revision, sync.binding, busy]);
  const load = async (path: string) => {
    const text = await readTextFile(path);
    enableSync(false);
    follow(false);
    const kind = framework(path, text);
    pendingSelection.current = rangeFor(text, kind);
    link({ path, source: text, kind });
    mark(false);
    stage(undefined);
    review(undefined);
    image("");
  };
  const key = file?.path.split(/[\\/]/).pop() || "Component";
  const add = async () => {
    if (!draft) return;
    await change("Import editable screen", [draft.frame]);
    stage(undefined);
    tell("Added to Canvas");
  };
  async function capture() {
    const result = await captureLocal(pane, live);
    liveUrl.current = live;
    open("");
    stage(undefined);
    displayDiff("");
    follow(false);
    image(
      result.screenshot ? "data:image/png;base64," + result.screenshot : "",
    );
    const next = await importMarkup(
      result.html,
      "HTML",
      result.title || "Local app",
      frames,
      result.width,
      result.height,
    );
    if (result.omitted)
      next.warnings.push(result.omitted + " nodes outside capture limits");
    stage(next);
  }
  const compare = async () => {
    if (!shot || !frame) return;
    const img = new Image();
    img.src = shot;
    await img.decode();
    const { canvas } = await canvasFrameToCanvas(frame, {
      maxSide: 900,
      resolveAsset: canvasAssetUrl,
    });
    const ctx = canvas.getContext("2d")!,
      { width, height } = canvas;
    const before = ctx.getImageData(0, 0, width, height).data;
    ctx.drawImage(img, 0, 0, width, height);
    const after = ctx.getImageData(0, 0, width, height).data;
    let changed = 0;
    const mask = ctx.createImageData(width, height);
    for (let i = 0; i < after.length; i += 4) {
      if (
        Math.max(
          Math.abs(before[i] - after[i]),
          Math.abs(before[i + 1] - after[i + 1]),
          Math.abs(before[i + 2] - after[i + 2]),
        ) > 18
      ) {
        changed++;
        mask.data[i] = 248;
        mask.data[i + 1] = 72;
        mask.data[i + 2] = 104;
        mask.data[i + 3] = 255;
      } else {
        mask.data[i] = after[i];
        mask.data[i + 1] = after[i + 1];
        mask.data[i + 2] = after[i + 2];
        mask.data[i + 3] = 90;
      }
    }
    ctx.putImageData(mask, 0, 0);
    displayDiff(canvas.toDataURL());
    tell(
      ((100 * changed) / (width * height)).toFixed(1) +
        "% pixels differ at " +
        width +
        " × " +
        height +
        " (scaled to fit)",
    );
  };
  if (sync.binding)
    return (
      <div className="vg-row">
        <strong>{sync.error ? "Sync stopped" : "Two-way sync"}</strong>
        <span>
          {sync.binding.frame.title} · {sync.binding.path}
        </span>
        <small role="status">{sync.error || sync.status}</small>
        <button
          onClick={() => {
            sync.stop();
            link(undefined);
            review(undefined);
            enableSync(false);
          }}
        >
          Disconnect
        </button>
      </div>
    );
  if (live)
    return (
      <>
        <div className="vg-row">
          <button disabled={busy} onClick={() => open("")}>
            Close preview
          </button>
          {frame && (
            <button
              disabled={busy}
              aria-pressed={split}
              onClick={() => compareLive(!split)}
            >
              Side by side
            </button>
          )}
          <button
            className="primary"
            disabled={!pane || busy}
            onClick={() => void run(capture)}
          >
            Capture visible page
          </button>
        </div>
        {file &&
          patch &&
          frame &&
          patch.frame === frame &&
          file.source !== patch.next && (
            <div className="vg-row">
              <button
                disabled={busy || !pane || disabled || stale}
                onClick={() =>
                  void run(async () => {
                    const { liveMeasurement, verifyRunningPatch } =
                      await import("../../model/canvasCorrection");
                    const read = await liveMeasurement(frame, () =>
                      captureLocal(pane, live),
                    );
                    const { before, score } = await verifyRunningPatch(
                      read,
                      (restore) =>
                        restore
                          ? writeTextFile(file.path, file.source, patch.next)
                          : writeTextFile(file.path, patch.next, file.source),
                      tell,
                    );
                    remember({
                      path: file.path,
                      before: file.source,
                      after: patch.next,
                    });
                    link({ ...file, source: patch.next });
                    review(undefined);
                    enableSync(false);
                    tell(
                      "Live difference · " +
                        before.toFixed(2) +
                        "% → " +
                        score.toFixed(2) +
                        "% · Source updated",
                    );
                  })
                }
              >
                Approve and verify live
              </button>
              <small>
                Compare scaled screenshots. Restore the file unless the
                difference decreases.
              </small>
            </div>
          )}
        <div className="vg-pair">
          {split && frame && (
            <div key="design">
              <h3>Canvas · {frame.title}</h3>
              <CanvasFramePreview
                frame={frame}
                workId={workId}
                fitHeight={288}
                activeLayer={layerId}
              />
            </div>
          )}
          <div key="live">
            <h3>Running app</h3>
            <div ref={viewport} style={{ height: 288 }} />
          </div>
        </div>
        <small role="status">{status}</small>
      </>
    );
  return (
    <>
      <div className="vg-row">
        <input
          aria-label="Local app URL"
          className="flex-1"
          value={url}
          onChange={(e) => input(e.target.value)}
        />
        <button
          disabled={busy}
          onClick={() => void run(async () => open(localApp(url).href))}
        >
          Open local app
        </button>
      </div>
      <div className="vg-row">
        <button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const path = (await pickFiles("Choose a component or page"))?.[0];
              if (path) await load(path);
            })
          }
        >
          Choose source file
        </button>
        {file && (
          <>
            <span title={file.path}>
              {key} · {file.kind}
            </span>
            <button
              disabled={busy}
              onClick={() => void run(() => load(file.path))}
            >
              {stale ? "File changed · reload" : "Reload"}
            </button>
          </>
        )}
      </div>
      {!file && !draft && frame && (
        <div className="vg-pair">
          <div>
            <div className="vg-row justify-between">
              <h3>{frame.title}</h3>
              <small>
                {frame.width} × {frame.height}
              </small>
            </div>
            <CanvasFramePreview
              frame={frame}
              workId={workId}
              fitHeight={288}
              activeLayer={layerId}
            />
          </div>
        </div>
      )}
      {file && (
        <>
          <label className="vg-row">
            <input
              type="checkbox"
              checked={watch}
              onChange={(e) => follow(e.target.checked)}
            />{" "}
            Refresh preview when source changes
          </label>
          <label>
            Select the markup you want to sync
            <textarea
              ref={source}
              aria-label="Source markup"
              readOnly
              className="vg-source"
              rows={7}
              value={file.source}
              onSelect={() => {
                review(undefined);
                enableSync(false);
              }}
            />
          </label>
          <div className="vg-row">
            <button
              disabled={busy || stale}
              onClick={() =>
                void run(async () => {
                  const el = source.current!;
                  image("");
                  stage(
                    await importMarkup(
                      file.source.slice(el.selectionStart, el.selectionEnd) ||
                        file.source,
                      file.kind,
                      key,
                      frames,
                      frame?.width,
                      frame?.height,
                    ),
                  );
                })
              }
            >
              Preview as layers
            </button>
            {frame && (
              <button
                disabled={busy || disabled || stale}
                onClick={() =>
                  void run(async () => {
                    const { selectionStart: start, selectionEnd: end } =
                      source.current!;
                    const before = file.source.slice(start, end);
                    if (!before.trim())
                      throw Error("Select the markup to compare");
                    review(undefined);
                    const { correctMarkup } =
                      await import("../../model/canvasCorrection");
                    const result = await correctMarkup(
                      before,
                      file.kind,
                      frame,
                      tell,
                    );
                    image("");
                    stage({ frame: result.frame, warnings: [] });
                    if (result.score < result.initial)
                      review({
                        ...projectPatch(file.source, start, end, result.html),
                        start,
                        frame,
                      });
                    tell(
                      "Static pixel difference · " +
                        result.initial.toFixed(2) +
                        "% → " +
                        result.score.toFixed(2) +
                        "%" +
                        (result.score === 0
                          ? " · Matched"
                          : result.initial === result.score
                            ? " · No improvement"
                            : " · Review changes"),
                    );
                  })
                }
              >
                Auto-match styles
              </button>
            )}
            {frame && (
              <button
                disabled={busy || stale || disabled}
                onClick={() =>
                  void run(async () => {
                    const { selectionStart: start, selectionEnd: end } =
                      source.current!;
                    review({
                      ...stylePatch(
                        file.source,
                        start,
                        end,
                        frame,
                        file.kind,
                        layerId,
                      ),
                      start,
                      frame,
                      stylesOnly: true,
                    });
                  })
                }
              >
                Review styles only
              </button>
            )}
            {frame && (
              <button
                disabled={busy || stale || disabled}
                onClick={() =>
                  void run(async () => {
                    const { selectionStart: start, selectionEnd: end } =
                      source.current!;
                    review({
                      ...projectPatch(
                        file.source,
                        start,
                        end,
                        componentMarkup(frame, file.kind),
                      ),
                      start,
                      frame,
                    });
                  })
                }
              >
                Review source change
              </button>
            )}
          </div>
        </>
      )}
      {patch && file && frame && patch.frame === frame && (
        <>
          <div className="vg-pair">
            {[patch.before, patch.replacement].map((code, i) => (
              <div key={i}>
                <h3>{i ? "Proposed" : "Current"}</h3>
                <pre className="vg-source">{code}</pre>
              </div>
            ))}
          </div>
          {patch.stylesOnly ? (
            <p>Only the selected style attribute will change.</p>
          ) : (
            <p>
              Replacing this region removes any handlers, bindings and component
              references inside it.
            </p>
          )}
          <div className="vg-row">
            <button
              disabled={busy || disabled || stale || file.source === patch.next}
              onClick={() => void run(async () => open(localApp(url).href))}
            >
              Check in running app
            </button>
            <label className="vg-row">
              <input
                type="checkbox"
                checked={automatic}
                onChange={(e) => enableSync(e.target.checked)}
              />{" "}
              Auto-write future edits both ways while this page is open
            </label>
            <button
              onClick={() => {
                enableSync(false);
                review(undefined);
              }}
            >
              Discard
            </button>
            <button
              className="primary"
              disabled={
                busy ||
                stale ||
                disabled ||
                (file.source === patch.next && !automatic)
              }
              onClick={() =>
                void run(async () => {
                  if (file.source !== patch.next)
                    await writeTextFile(file.path, patch.next, file.source);
                  if (automatic)
                    sync.start(
                      frame,
                      file.path,
                      file.kind,
                      patch.next,
                      patch.start,
                      patch.replacement.length,
                      patch.stylesOnly
                        ? layerId || frame.layers.roots[0]
                        : undefined,
                    );
                  enableSync(false);
                  remember({
                    path: file.path,
                    before: file.source,
                    after: patch.next,
                  });
                  review(undefined);
                  pendingSelection.current = [
                    patch.start,
                    patch.start + patch.replacement.length,
                  ];
                  link({ ...file, source: patch.next });
                  tell("Source updated");
                })
              }
            >
              Approve replacement
            </button>
          </div>
        </>
      )}
      {undo && file?.path === undo.path && (
        <button
          disabled={busy || disabled}
          onClick={() =>
            void run(async () => {
              await writeTextFile(undo.path, undo.before, undo.after);
              remember(undefined);
              await load(undo.path);
              tell("Original source restored");
            })
          }
        >
          Undo source change
        </button>
      )}
      {draft && (
        <>
          <div className="vg-pair">
            {frame && (
              <div>
                <h3>Canvas</h3>
                <CanvasFramePreview
                  workId={workId}
                  frame={frame}
                  fitHeight={184}
                />
              </div>
            )}
            <div>
              <h3>{shot ? "Live capture" : "Imported layers"}</h3>
              {shot ? (
                <img src={shot} className="max-h-48" />
              ) : (
                <CanvasFramePreview
                  workId={workId}
                  frame={draft.frame}
                  fitHeight={184}
                />
              )}
            </div>
          </div>
          {shot && diff && (
            <img
              className="max-h-52 object-contain"
              src={diff}
              alt="Changed pixels highlighted in red"
            />
          )}
          {draft.warnings.length > 0 && (
            <small>
              {draft.warnings.length} import warnings ·{" "}
              {draft.warnings.slice(0, 2).join(", ")}
            </small>
          )}
          <div className="vg-row">
            <button disabled={busy || disabled} onClick={() => void run(add)}>
              Add editable screen
            </button>
            {frame && (
              <button
                disabled={busy || disabled || frame.locked}
                onClick={() =>
                  void run(async () => {
                    await change("Sync from source", [
                      {
                        ...frame,
                        layers: draft.frame.layers,
                        width: draft.frame.width,
                        height: draft.frame.height,
                      },
                    ]);
                    stage(undefined);
                  })
                }
              >
                Replace selected screen
              </button>
            )}
            {shot && frame && (
              <button disabled={busy} onClick={() => void run(compare)}>
                Compare pixels
              </button>
            )}
            {shot && diff && frame && (
              <button
                disabled={busy || disabled}
                onClick={() =>
                  ask(
                    [
                      "Compare the running app at " +
                        JSON.stringify(liveUrl.current) +
                        " against Canvas work " +
                        workId +
                        " frame " +
                        frame.id +
                        ".",
                      file
                        ? "Review " +
                          JSON.stringify(file.path) +
                          " and reuse existing project components."
                        : "Identify the source component.",
                      status,
                      "Inspect both screenshots at matching viewport sizes. Propose the smallest visual correction as a patch for review, preserve all behavior. Wait for approval before writing files. Then verify both views again.",
                    ].join(" "),
                  )
                }
              >
                Propose visual fixes
              </button>
            )}
          </div>
        </>
      )}
      {frame && file && (
        <button
          disabled={busy || disabled}
          onClick={() =>
            ask(
              "Read " +
                JSON.stringify(file.path) +
                " and its shared components, theme and imports. Compare with canvas_screenshot for work " +
                workId +
                " frame " +
                frame.id +
                ". Reuse existing components and keep logic. Propose a diff in chat for approval. Do not write files.",
            )
          }
        >
          Plan component reuse
        </button>
      )}
      <small role="status">{status || (busy ? "Preparing…" : "")}</small>
    </>
  );
}
