import { CanvasTimeline } from "./CanvasTimeline";
import { CanvasChecks } from "./CanvasChecks";
import { BatchLayout, SystemLibrary, ShortcutEditor } from "./CanvasWorkbench";
import { journey, versionChanges } from "../../model/canvasIntelligence";
import { CanvasProject } from "./CanvasProject";
import {
  editInstruction,
  missingStates,
  screenBrief,
} from "../../model/canvasMentions";
import {
  buildCanvasApp,
  saveCanvasApp,
  reachableScreens,
} from "../../export/canvasApp";
import { palettes, themed } from "../../model/canvasStudio";
import {
  buildImageLayerTree,
  validateImageFile,
  readBlobAsBase64,
  loadImageDimensions,
  imageDataUrl,
  canAddAssets,
} from "../../model/canvasAssets";
import { runCanvasWrite } from "../../model/canvasStore";
import { canvasImportImage } from "../../model/canvasApi";
import { CanvasCodeReview } from "./CanvasCodeReview";
import { mountFrameOffscreen } from "../../export/canvasExport";
import { useState, useEffect, useMemo, type ReactNode } from "react";
import { htmlArtifactUrl } from "../../../artifacts/artifacts";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Modal } from "../../../../shared/ui/Modal";
import { CanvasFramePreview } from "../CanvasFramePreview";
import { canvasAssetUrl } from "../../model/canvasApi";
import { exportCanvasCode, tokensCss } from "../../model/canvasCode";
import { extractLayersForClipboard } from "../../model/canvasClipboard";
import { layerLabel, type CanvasSelection } from "../../model/canvasSelection";
import {
  CANVAS_SHORTCUTS,
  formatShortcutKeys,
  type CanvasShortcutAction,
} from "../../model/canvasShortcuts";
import { captureCanvasQaFrame } from "../../export/canvasQaSnapshot";
import { contrastRatio, parseColor } from "../../inspector/inspectorColor";
import {
  arrange,
  reflow,
  syncFrame,
  styleNode,
  triggers,
  type StudioData,
  type Wire,
  type Binding,
} from "../../model/canvasStudio";
import {
  lastDraft,
  checkpoint,
  versions,
  useSteps,
  type Version,
} from "../../model/canvasStudioStore";
import type { DesignFrame, CanvasWork, CanvasPage } from "../../model/types";
import { newCanvasId } from "../../model/canvasIds";
import { parseInlineStyle } from "../../model/canvasGestures";
import "./canvasStudio.css";

const tabs = [
  "Find",
  "Prototype",
  "Layout",
  "Components",
  "Styles",
  "Library",
  "AI design",
  "History",
  "Review",
  "Code",
  "Project",
] as const;
type Tab = (typeof tabs)[number];
type Issue = { layerId?: string; message: string; rule: string };
type Props = {
  sync: import("./useCanvasSync").CanvasSync;
  work: CanvasWork;
  page: CanvasPage;
  selection: CanvasSelection;
  data: StudioData;
  patch: (change: Partial<StudioData>) => void;
  readOnly: boolean;
  close: () => void;
  show: (frame: DesignFrame, id?: string) => void;
  play: (frame: DesignFrame) => void;
  change: (
    label: string,
    frames: DesignFrame[],
    studio?: Partial<StudioData>,
  ) => Promise<void>;
  connect: (wire: Wire) => void;
  links: Wire[];
  command: (action: CanvasShortcutAction) => void;
  ask: (prompt: string) => void;
  comment: (id: string, text: string) => Promise<boolean>;
  copy: (text: string) => Promise<unknown>;
  exportCode: (id: string, layer: string | null) => void;
  paused: boolean;
  pause: (next: boolean) => Promise<void>;
};
function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}
function Preview({ frame, workId }: { frame: DesignFrame; workId: string }) {
  return (
    <div
      inert
      className="min-w-0 rounded-xl border border-stroke bg-content/5 p-3"
    >
      <CanvasFramePreview
        frame={frame}
        workId={workId}
        fitHeight={240}
        className="flex items-center"
      />
    </div>
  );
}
function buttonLabel(label: string) {
  return label.length > 76 ? label.slice(0, 73) + "…" : label;
}

export function CanvasStudio({
  sync,
  work,
  page,
  selection,
  data,
  patch,
  close,
  show,
  play,
  change,
  connect,
  links,
  command,
  ask,
  comment,
  copy,
  exportCode,
  paused,
  pause,
  readOnly,
}: Props) {
  const key = work.id + "/" + page.id;
  const projectFrames = work.pages.flatMap((p) =>
    p.frames.filter((f) => !f.hidden),
  );
  const frames = page.frames.filter((f) => !f.hidden);
  const [tab, setTab] = useState<Tab>("Find");
  const [frameId, select] = useState(
    selection.activeFrameId ?? selection.frameIds[0],
  );
  const frame = frames.find((f) => f.id === frameId) ?? frames[0];
  const [layerId, selectLayer] = useState(selection.layerIds[0] ?? "");
  const elements =
    frame?.layers.nodes.filter((n) => n.type === "element") ?? [];
  const layer = elements.find((n) => n.id === layerId);
  const editTarget = frame?.layers.nodes.find((n) => n.id === layerId);
  const [mode, setMode] = useState<"Light" | "Dark">("Light");
  const palette = data.styles?.[mode] ?? palettes[mode];
  const [query, search] = useState("");
  const [dest, target] = useState("");
  const [when, guard] = useState(""),
    [assign, write] = useState(""),
    [stagger, offset] = useState(0);
  const [trigger, setTrigger] = useState<Wire["trigger"]>("Click");
  const [motion, animate] = useState<Wire["motion"]>("Fade");
  const [review, setReview] = useState(false);
  useEffect(() => {
    if (isTauri())
      void invoke<boolean>("canvas_review_mode", { key })
        .then(setReview)
        .catch(() => {});
  }, [key]);
  const [duration, setDuration] = useState(210);
  const [easing, setEasing] = useState<Wire["easing"]>("ease-out");
  const [condition, setCondition] = useState<Wire["condition"]>("Always");
  const [delay, setDelay] = useState(1200);
  const [width, size] = useState(390),
    [height, resize] = useState(844);
  const [section, nameSection] = useState("");
  const [name, rename] = useState("");
  const [items, list] = useState<Version[]>([]);
  const [version, choose] = useState(0);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [feedback, notes] = useState<
    { id: string; text: string; revision: number }[]
  >([]);
  const [app, previewApp] = useState("");
  useEffect(() => previewApp(""), [frame?.id, frame?.revision, links, tab]);
  const [format, language] = useState("React");
  const [brief, describe] = useState("");
  const [reference, refer] = useState("");
  const [busy, wait] = useState(false);
  const [message, tell] = useState("");
  const [error, fail] = useState("");
  const steps = useSteps(work.id, page.id);
  const running = steps.find(
    (s) => s.threadId && (s.phase === "Preparing" || s.phase === "Building"),
  );
  const [recovery, recover] = useState<DesignFrame | null>();
  useEffect(() => {
    let active = true;
    if (tab === "History")
      void lastDraft(key)
        .then((f) => {
          if (active) recover(f);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [key, tab]);
  const selected = frames.filter(
    (f) => selection.frameIds.includes(f.id) && !f.locked,
  );
  const editable = !readOnly && !frame?.locked;
  const binding = frame && data.bindings[frame.id];
  const source = binding && frames.find((f) => f.id === binding.source);
  const past = items.filter((v) => v.frame.id === frame?.id);
  const prior = past[version] ?? past[0];
  const scoped = useMemo(() => {
    if (!frame || !layer) return frame;
    return {
      ...frame,
      layers:
        extractLayersForClipboard(frame.layers, [layer.id]) ?? frame.layers,
    };
  }, [frame, layer]);
  const responsive = useMemo(
    () => frame && reflow(frame, width, height),
    [frame, width, height],
  );
  useEffect(() => {
    let active = true;
    if (tab === "History")
      void versions(key)
        .then((v) => {
          if (active) list(v ?? []);
        })
        .catch(() => fail("Local history unavailable"));
    return () => {
      active = false;
    };
  }, [key, tab]);
  useEffect(() => {
    setIssues(null);
    choose(0);
  }, [frame?.id, frame?.revision]);
  const run = async (fn: () => Promise<unknown>, success = "") => {
    if (busy) return;
    wait(true);
    fail("");
    tell("");
    try {
      await fn();
      tell(success);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      wait(false);
    }
  };
  const save = (label: string, updates: DesignFrame[]) =>
    run(async () => {
      await change(label, updates);
      close();
    });
  const add = (kind: Binding["kind"], content: DesignFrame, title: string) => {
    const id = newCanvasId("frame");
    const next = {
      ...content,
      id,
      title,
      x: Math.max(...frames.map((f) => f.x + f.width)) + 96,
      y: frame.y,
      revision: 0,
      locked: false,
      lastLayerEdit: undefined,
    };
    void run(async () => {
      await change("Create " + kind, [next], {
        bindings: {
          ...data.bindings,
          [id]: { source: frame.id, kind, overrides: [] },
        },
      });
      close();
    });
  };
  const match = (text: string) =>
    text.toLowerCase().includes(query.trim().toLowerCase());
  const go = (next: Tab) => {
    setTab(next);
    fail("");
    tell("");
  };
  const request = (instruction: string) => {
    const scope = frame
      ? "Frame " + frame.id + (layer ? " / layer " + layer.id : "")
      : "New frame";
    const ref = frames.find((f) => f.id === reference);
    ask(
      [
        "Design Canvas work " + work.id + " / page " + page.id,
        scope,
        instruction,
        frame ? screenBrief(work, page, [frame], links) : "",
        brief,
        ref
          ? "Use canvas_screenshot on reference frame " +
            ref.id +
            " as visual direction."
          : "",
        "Respect locked frames. Send the layout skeleton first, then one named group per write. Preserve unrelated layers and stable IDs.",
      ]
        .filter(Boolean)
        .join("\n"),
    );
    close();
  };
  const importReference = async (file: File) => {
    const validation = validateImageFile(file);
    if (!validation.ok || !validation.mimeType)
      throw Error(validation.error ?? "Unsupported image");
    if (!canAddAssets(work, 1)) throw Error("Canvas asset limit reached");
    const dataBase64 = await readBlobAsBase64(file);
    const mimeType = validation.mimeType;
    const dims = await loadImageDimensions(imageDataUrl(mimeType, dataBase64));
    const assetId = newCanvasId("asset"),
      id = newCanvasId("frame");
    const scale = Math.min(1, 4096 / dims.width, 16384 / dims.height);
    const width = Math.max(16, Math.round(dims.width * scale)),
      height = Math.max(16, Math.round(dims.height * scale));
    const title = file.name.slice(0, 100);
    await runCanvasWrite(
      work.id,
      () =>
        canvasImportImage({
          workId: work.id,
          id: assetId,
          mimeType,
          dataBase64,
          name: title,
          ...dims,
        }),
      (r) => ({ revision: r.revision }),
    );
    const { tree } = buildImageLayerTree({
      assetId,
      width,
      height,
      x: 0,
      y: 0,
      createId: () => newCanvasId("layer"),
    });
    await change("Import reference", [
      {
        id,
        title,
        width,
        height,
        layers: tree,
        x: Math.max(0, ...frames.map((f) => f.x + f.width)) + 96,
        y: frame?.y ?? 0,
        revision: 0,
        locked: true,
      },
    ]);
    refer(id);
  };
  const inspect = async () => {
    const snap = await captureCanvasQaFrame(frame, {
      resolveAsset: canvasAssetUrl,
      includeAxe: true,
    });
    if (isTauri()) {
      setIssues(await invoke<Issue[]>("canvas_review_frame", { frame: snap }));
      return;
    }
    const found: Issue[] = snap.axe.map((a) => ({
      layerId: a.layerId,
      rule: a.rule,
      message: a.message ?? a.rule,
    }));
    for (const n of snap.layers) {
      const issue = (rule: string, message: string) =>
        found.push({ rule, message, layerId: n.id });
      if (
        n.clipped ||
        n.rect.x < 0 ||
        n.rect.y < 0 ||
        n.rect.x + n.rect.width > frame.width + 1 ||
        n.rect.y + n.rect.height > frame.height + 1
      )
        issue("overflow", "Content extends outside its bounds");
      const fg = parseColor(n.styles.color),
        bg = parseColor(n.styles["background-color"]);
      if (n.text && fg && bg && bg.a === 1 && contrastRatio(fg, bg) < 4.5)
        issue("contrast", "Check text contrast");
      if (n.tag === "img" && n.alt === undefined)
        issue("alt", "Missing image description");
    }
    setIssues(found);
  };
  const commands = CANVAS_SHORTCUTS.filter(
    (c) =>
      match(c.label + " " + c.keys) &&
      !["opacity", "studio"].includes(c.action),
  );
  const results: { f: DesignFrame; id: string; label: string }[] = [];
  if (tab === "Find")
    for (const f of frames) {
      if (match(f.title + " " + (data.sections[f.id] ?? "")))
        results.push({ f, id: "", label: f.title });
      if (!query.trim()) continue;
      for (const n of f.layers.nodes) {
        if (results.length >= 100) break;
        const label = layerLabel(n);
        if (match(n.type === "text" ? n.text : label))
          results.push({ f, id: n.id, label });
      }
    }
  const duplicate = new Map<string, string[]>();
  if (tab === "Components")
    for (const f of frames)
      for (const node of f.layers.nodes)
        if (node.type === "element" && (node.children?.length ?? 0) > 0) {
          const signature =
            node.tag +
            " " +
            (node.attributes?.class ?? "") +
            " " +
            (node.attributes?.style ?? "");
          if (signature.trim() === node.tag) continue;
          const group = duplicate.get(signature) ?? [];
          group.push(f.title + " · " + layerLabel(node));
          duplicate.set(signature, group);
        }
  const code = useMemo(() => {
    if (tab !== "Code" || !frame) return "";
    if (format === "HTML") {
      const mounted = mountFrameOffscreen(scoped, {
        container: document.createElement("div"),
        resolveAsset: (id) => "vg-asset:" + id,
      });
      if (!mounted) return "";
      try {
        if (!mounted.frameElement) return "";
        const root = mounted.frameElement.cloneNode(true) as HTMLElement;
        for (const el of root.querySelectorAll("[data-vc-layer]")) {
          const n = scoped.layers.nodes.find(
            (n) => n.id === el.getAttribute("data-vc-layer"),
          );
          el.removeAttribute("data-vc-layer");
          if (n?.type === "element" && el.hasAttribute("inert")) {
            el.removeAttribute("inert");
            el.removeAttribute("tabindex");
            if (n.attributes?.disabled === undefined)
              el.removeAttribute("disabled");
            (el as HTMLElement).style.removeProperty("pointer-events");
          }
        }
        return root.innerHTML;
      } finally {
        mounted.cleanup();
      }
    }
    if (format === "Tokens") return tokensCss(work.variables ?? []);
    if (format === "CSS")
      return Object.entries(
        parseInlineStyle(layer?.attributes?.style ?? frame.style),
      )
        .map(([p, v]) => p + ": " + v + ";")
        .join("\n");
    return exportCanvasCode(
      frame,
      format === "Tailwind" ? "tailwind" : "react_inline",
      layer?.id,
      work.variables,
    );
  }, [frame, layer, format, tab, work.variables]);

  return (
    <Modal title="Canvas tools" size="lg" fitViewport onClose={close}>
      <div className="canvas-studio" data-canvas-studio>
        <nav>
          {tabs.map((t) => (
            <button key={t} aria-pressed={t === tab} onClick={() => go(t)}>
              {t}
            </button>
          ))}
        </nav>
        <section>
          {frame && tab !== "Find" && (
            <Row>
              <select
                aria-label="Screen"
                value={frame.id}
                onChange={(e) => {
                  select(e.target.value);
                  selectLayer("");
                  target("");
                }}
              >
                {frames.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
              {[
                "Prototype",
                "Components",
                "AI design",
                "Layout",
                "Library",
                "Project",
                "Code",
                "History",
              ].includes(tab) && (
                <select
                  aria-label="Layer"
                  value={
                    tab === "AI design"
                      ? (editTarget?.id ?? "")
                      : (layer?.id ?? "")
                  }
                  onChange={(e) => selectLayer(e.target.value)}
                >
                  <option value="">Whole screen</option>
                  {(tab === "AI design" ? frame.layers.nodes : elements).map(
                    (n) => (
                      <option key={n.id} value={n.id}>
                        {buttonLabel(layerLabel(n))}
                      </option>
                    ),
                  )}
                </select>
              )}
              <button
                onClick={() =>
                  show(frame, tab === "AI design" ? editTarget?.id : layer?.id)
                }
              >
                Locate
              </button>
            </Row>
          )}
          {error && (
            <p role="alert" className="text-red-500">
              {error}
            </p>
          )}
          {message && <p role="status">{message}</p>}
          {busy && <p role="status">Working…</p>}
          {tab === "Find" ? (
            <>
              <ShortcutEditor data={data} patch={patch} />
              <input
                type="search"
                className="w-full"
                aria-label="Find screens, layers or commands"
                autoFocus
                value={query}
                placeholder="Find screens, layers or commands"
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && query.trim()) {
                    const first = results[0];
                    if (first) show(first.f, first.id);
                    else if (commands.length) command(commands[0].action);
                  }
                }}
              />
              <Row>
                <button
                  aria-pressed={data.map}
                  onClick={() => patch({ map: !data.map })}
                >
                  Minimap
                </button>
                <button
                  aria-pressed={data.flow}
                  onClick={() => patch({ flow: !data.flow })}
                >
                  Flow connections
                </button>
                {frame && (
                  <button className="primary" onClick={() => play(frame)}>
                    Play prototype
                  </button>
                )}
              </Row>
              <div className="studio-columns">
                <div>
                  <h3>Screens & layers</h3>
                  {results
                    .filter((r) => query || !r.id)
                    .slice(0, 100)
                    .map(({ f, id, label }) => (
                      <button
                        key={f.id + "/" + id}
                        className="item"
                        onClick={() => show(f, id)}
                      >
                        <span className="truncate">{label}</span>
                        <small>{id ? f.title : data.sections[f.id]}</small>
                      </button>
                    ))}
                </div>
                <div>
                  <h3>Commands</h3>
                  {commands.map((c) => (
                    <button
                      key={c.action + c.keys}
                      className="item"
                      onClick={() => command(c.action)}
                    >
                      {c.label}
                      <small>{formatShortcutKeys(c.keys)}</small>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : !frame && tab !== "Project" && tab !== "AI design" ? (
            <p>Add a screen to start.</p>
          ) : null}
          {tab === "Project" && (
            <CanvasProject
              sync={sync}
              layerId={layer?.id}
              workId={work.id}
              frame={frame}
              frames={frames}
              change={change}
              ask={(text) => {
                ask(text);
                close();
              }}
              disabled={readOnly}
            />
          )}
          {frame && tab === "Prototype" && (
            <>
              <Row>
                <button className="primary" onClick={() => play(frame)}>
                  Play prototype
                </button>
                <button
                  aria-pressed={data.flow}
                  onClick={() => patch({ flow: !data.flow })}
                >
                  Flow connections
                </button>
              </Row>
              <details>
                <summary>Journey from {frame.title}</summary>
                {journey(projectFrames, links, frame.id).map((s) => (
                  <button
                    key={s.id}
                    className="item"
                    disabled={!frames.some((f) => f.id === s.id)}
                    onClick={() => {
                      select(s.id);
                      selectLayer("");
                      target("");
                    }}
                  >
                    {s.title}
                    <small>{s.status}</small>
                  </button>
                ))}
              </details>
              <Preview frame={frame} workId={work.id} />
              <Row>
                <select
                  aria-label="Trigger"
                  value={trigger}
                  onChange={(e) =>
                    setTrigger(e.target.value as Wire["trigger"])
                  }
                >
                  {triggers.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                {trigger === "After delay" && (
                  <input
                    aria-label="Delay in milliseconds"
                    type="number"
                    min={250}
                    value={delay}
                    onChange={(e) => setDelay(+e.target.value)}
                  />
                )}
                <select
                  aria-label="Destination"
                  value={dest}
                  onChange={(e) => target(e.target.value)}
                >
                  <option value="">Destination</option>
                  {work.pages
                    .filter((p) => p.id !== page.id)
                    .map((p) => (
                      <optgroup key={p.id} label={p.title}>
                        {p.frames
                          .filter((f) => !f.hidden)
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {p.title} / {f.title}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  {frames
                    .filter((f) => f.id !== frame.id)
                    .map((f) => (
                      <option value={f.id} key={f.id}>
                        {f.title}
                      </option>
                    ))}
                </select>
                <select
                  aria-label="Transition"
                  value={motion}
                  onChange={(e) => animate(e.target.value as Wire["motion"])}
                >
                  {[
                    "Fade",
                    "Slide",
                    "Instant",
                    "Overlay",
                    "Drawer",
                    "Smart",
                  ].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <button
                  disabled={
                    !editable ||
                    !dest ||
                    !frame.layers.roots.length ||
                    [when, assign].some(
                      (s) => s.trim() && !/^[a-z][\w-]*=[^=]+$/i.test(s.trim()),
                    )
                  }
                  onClick={() =>
                    connect({
                      from: frame.id,
                      layer: layer?.id ?? frame.layers.roots[0],
                      to: dest,
                      when: when.trim() || undefined,
                      assign: assign.trim() || undefined,
                      stagger,
                      trigger,
                      motion,
                      delay,
                      duration,
                      easing,
                      condition:
                        trigger === "Click" || trigger === "Enter"
                          ? condition
                          : "Always",
                    })
                  }
                >
                  Connect
                </button>
              </Row>
              <Row>
                {motion !== "Instant" && (
                  <>
                    <label>
                      Duration (ms){" "}
                      <input
                        aria-label="Duration (ms)"
                        type="number"
                        min={0}
                        max={3000}
                        step={10}
                        value={duration}
                        onChange={(e) =>
                          setDuration(
                            Math.max(0, Math.min(3000, +e.target.value)),
                          )
                        }
                      />
                    </label>
                    <select
                      aria-label="Easing"
                      value={easing}
                      onChange={(e) =>
                        setEasing(e.target.value as Wire["easing"])
                      }
                    >
                      {["ease-out", "ease-in-out", "linear"].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </>
                )}
                {(trigger === "Click" || trigger === "Enter") && (
                  <select
                    aria-label="Form condition"
                    value={condition}
                    onChange={(e) =>
                      setCondition(e.target.value as Wire["condition"])
                    }
                  >
                    <option>Always</option>
                    <option value="Valid">Valid form</option>
                    <option value="Invalid">Invalid form</option>
                  </select>
                )}
              </Row>
              <details>
                <summary>Variables & timing</summary>
                <div className="vg-inspector">
                  <label>
                    Only when
                    <input
                      value={when}
                      placeholder="cart=full"
                      onChange={(e) => guard(e.target.value)}
                    />
                  </label>
                  <label>
                    Set on arrival
                    <input
                      value={assign}
                      placeholder="cart=full"
                      onChange={(e) => write(e.target.value)}
                    />
                  </label>
                  {motion === "Smart" && (
                    <label>
                      Layer stagger · {stagger} ms
                      <input
                        type="range"
                        min="0"
                        max="120"
                        value={stagger}
                        onChange={(e) => offset(+e.target.value)}
                      />
                    </label>
                  )}
                </div>
              </details>
              {data.links
                .filter((l) => l.from === frame.id)
                .map((link, i) => {
                  const screen = projectFrames.find((f) => f.id === link.to);
                  if (!screen || !editable) return null;
                  return (
                    <details key={link.to + ":" + link.layer + ":" + i}>
                      <summary className="cursor-pointer">
                        Timeline · {link.trigger} → {screen.title}
                      </summary>
                      <CanvasTimeline
                        workId={work.id}
                        frame={screen}
                        tracks={link.tracks ?? []}
                        save={(tracks) =>
                          patch({
                            links: data.links.map((l) =>
                              l === link ? { ...l, tracks } : l,
                            ),
                          })
                        }
                      />
                    </details>
                  );
                })}
              {links
                .filter((l) => l.from === frame.id)
                .map((l, i) => (
                  <Row key={i}>
                    <span>
                      {elements.some((n) => n.id === l.layer)
                        ? layerLabel(elements.find((n) => n.id === l.layer)!)
                        : frame.title}{" "}
                      · {l.trigger} →{" "}
                      {
                        work.pages
                          .flatMap((p) => p.frames)
                          .find((f) => f.id === l.to)?.title
                      }{" "}
                      · {l.motion} {l.duration ?? 210}ms{" "}
                      {l.when && " if " + l.when}{" "}
                      {l.assign && " set " + l.assign}{" "}
                      {l.condition && l.condition !== "Always"
                        ? " · " + l.condition
                        : ""}
                    </span>
                    {data.links.includes(l) && (
                      <button
                        disabled={!editable}
                        onClick={() =>
                          patch({ links: data.links.filter((a) => a !== l) })
                        }
                      >
                        Disconnect
                      </button>
                    )}
                  </Row>
                ))}
            </>
          )}
          {frame && tab === "Library" && (
            <SystemLibrary
              data={data}
              patch={patch}
              pageFrames={frames}
              work={work}
              frame={frame}
              layerId={layer?.id}
              disabled={!editable}
              apply={change}
            />
          )}
          {frame && tab === "Layout" && (
            <>
              <BatchLayout
                key={frame.id}
                frame={frame}
                ids={
                  layer &&
                  selection.activeFrameId === frame.id &&
                  selection.layerIds.includes(layer.id)
                    ? selection.layerIds
                    : layer
                      ? [layer.id]
                      : frame.layers.roots
                }
                apply={save}
                disabled={!editable}
              />
              <Row>
                <button
                  disabled={readOnly || data.breakpoints?.includes(width)}
                  onClick={() =>
                    patch({
                      breakpoints: [
                        ...new Set([...(data.breakpoints ?? []), width]),
                      ].sort((a, b) => a - b),
                    })
                  }
                >
                  Save breakpoint
                </button>
                {data.breakpoints?.map((w) => (
                  <span key={w}>
                    <button aria-pressed={width === w} onClick={() => size(w)}>
                      {w}px
                    </button>
                    <button
                      disabled={readOnly}
                      aria-label={"Remove breakpoint " + w}
                      onClick={() =>
                        patch({
                          breakpoints: data.breakpoints?.filter((x) => x !== w),
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button
                  disabled={!editable}
                  onClick={() =>
                    request(
                      "Adapt this layout at " +
                        [...(data.breakpoints ?? []), width].join(", ") +
                        "px. Create separate, responsive alternatives. Check clipping and preserve all actions.",
                    )
                  }
                >
                  Adapt with AI
                </button>
              </Row>
              <Row>
                {[
                  [390, 844, "Phone"],
                  [834, 1194, "Tablet"],
                  [1440, 900, "Desktop"],
                ].map(([w, h, label]) => (
                  <button
                    key={label}
                    aria-pressed={width === w}
                    onClick={() => {
                      size(+w);
                      resize(+h);
                    }}
                  >
                    {label}
                  </button>
                ))}
                <button
                  onClick={() => {
                    size(height);
                    resize(width);
                  }}
                >
                  Rotate
                </button>
                <span>
                  {width} × {height}
                </span>
              </Row>
              <input
                className="w-full"
                type="range"
                aria-label="Preview width"
                min={280}
                max={1920}
                value={width}
                onChange={(e) => size(+e.target.value)}
              />
              <Preview frame={responsive} workId={work.id} />
              <Row>
                <button
                  className="primary"
                  disabled={!editable || !!binding}
                  onClick={() =>
                    add("device", responsive, frame.title + " · " + width)
                  }
                >
                  Create linked size
                </button>
                <button
                  disabled={!editable}
                  onClick={() => save("Resize screen", [responsive])}
                >
                  Apply size
                </button>
              </Row>
              {selected.length > 1 && (
                <>
                  <h3>Arrange selection</h3>
                  <Row>
                    {(["x", "y"] as const).flatMap((a) =>
                      (["start", "center", "end", "space"] as const).map(
                        (h) => (
                          <button
                            key={a + h}
                            disabled={readOnly}
                            onClick={() =>
                              save("Arrange frames", arrange(selected, a, h))
                            }
                          >
                            {a === "x" ? "Horizontal" : "Vertical"} {h}
                          </button>
                        ),
                      ),
                    )}
                  </Row>
                </>
              )}
              <Row>
                <input
                  aria-label="Section name"
                  placeholder="Section name"
                  value={section}
                  onChange={(e) => nameSection(e.target.value)}
                />
                <button
                  disabled={readOnly}
                  onClick={() => {
                    patch({
                      sections: {
                        ...data.sections,
                        ...Object.fromEntries(
                          (selected.length ? selected : [frame]).map((f) => [
                            f.id,
                            section,
                          ]),
                        ),
                      },
                    });
                    tell("Section updated");
                  }}
                >
                  Group screens
                </button>
              </Row>
            </>
          )}
          {frame && tab === "Styles" && (
            <>
              <Row>
                {(["Light", "Dark"] as const).map((t) => (
                  <button
                    key={t}
                    aria-pressed={mode === t}
                    onClick={() => setMode(t)}
                  >
                    {t}
                  </button>
                ))}
                <button
                  disabled={!editable}
                  onClick={() =>
                    patch({
                      styles: { ...data.styles, [mode]: palettes[mode] },
                    })
                  }
                >
                  Reset style
                </button>
              </Row>
              <div className="studio-columns">
                <div className="space-y-2">
                  {Object.entries(palette).map(([key, value]) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2"
                    >
                      {key}
                      <input
                        disabled={!editable}
                        className="w-36"
                        type={
                          key === "Surface" ||
                          key === "Text" ||
                          key === "Accent"
                            ? "color"
                            : "text"
                        }
                        value={value}
                        onChange={(e) =>
                          patch({
                            styles: {
                              ...data.styles,
                              [mode]: { ...palette, [key]: e.target.value },
                            },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <Preview frame={themed(frame, palette)} workId={work.id} />
              </div>
              <Row>
                <button
                  className="primary"
                  disabled={!editable}
                  onClick={() =>
                    save("Apply design style", [themed(frame, palette)])
                  }
                >
                  Apply to screen
                </button>
                <button
                  disabled={readOnly || !selected.length}
                  onClick={() =>
                    save(
                      "Style selection",
                      selected.map((f) => themed(f, palette)),
                    )
                  }
                >
                  Apply to selection
                </button>
                <button
                  disabled={!editable}
                  onClick={() => {
                    const next = themed(frame, palette);
                    save("Create theme variant", [
                      {
                        ...next,
                        id: newCanvasId("frame"),
                        title: frame.title + " · " + mode,
                        x: Math.max(...frames.map((f) => f.x + f.width)) + 96,
                        revision: 0,
                      },
                    ]);
                  }}
                >
                  Create variant
                </button>
              </Row>
            </>
          )}
          {frame && tab === "Components" && (
            <>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!!data.autoSync}
                  disabled={readOnly}
                  onChange={(e) => patch({ autoSync: e.target.checked })}
                />
                Auto-sync layer edits to linked screens
              </label>
              <Preview frame={scoped} workId={work.id} />
              {source ? (
                <Row>
                  <span>Linked to {source.title}</span>
                  <button
                    disabled={!editable}
                    onClick={() =>
                      save("Refresh instance", [
                        syncFrame(source, frame, binding),
                      ])
                    }
                  >
                    Sync from source
                  </button>
                  {layer && (
                    <button
                      disabled={!editable}
                      aria-pressed={binding.overrides.includes(layer.id)}
                      onClick={() =>
                        patch({
                          bindings: {
                            ...data.bindings,
                            [frame.id]: {
                              ...binding,
                              overrides: binding.overrides.includes(layer.id)
                                ? binding.overrides.filter(
                                    (id) => id !== layer.id,
                                  )
                                : [...binding.overrides, layer.id],
                            },
                          },
                        })
                      }
                    >
                      Keep layer override
                    </button>
                  )}
                  <button
                    disabled={!editable}
                    onClick={() => {
                      const next = { ...data.bindings };
                      delete next[frame.id];
                      patch({ bindings: next });
                    }}
                  >
                    Detach
                  </button>
                </Row>
              ) : (
                <Row>
                  <button
                    disabled={!editable}
                    aria-pressed={data.masters.includes(frame.id)}
                    onClick={() =>
                      patch({
                        masters: data.masters.includes(frame.id)
                          ? data.masters.filter((id) => id !== frame.id)
                          : [...data.masters, frame.id],
                      })
                    }
                  >
                    Master component
                  </button>
                  <button
                    disabled={!editable || !data.masters.includes(frame.id)}
                    onClick={() =>
                      add("instance", frame, frame.title + " · Instance")
                    }
                  >
                    Create instance
                  </button>
                  <button
                    disabled={
                      !editable ||
                      !frames.some(
                        (f) =>
                          !f.locked && data.bindings[f.id]?.source === frame.id,
                      )
                    }
                    onClick={() =>
                      save(
                        "Publish component",
                        frames
                          .filter(
                            (f) =>
                              !f.locked &&
                              data.bindings[f.id]?.source === frame.id,
                          )
                          .map((f) => syncFrame(frame, f, data.bindings[f.id])),
                      )
                    }
                  >
                    Update linked screens
                  </button>
                  {layer && (
                    <button
                      disabled={!editable}
                      onClick={() => {
                        const id = newCanvasId("frame");
                        void run(async () => {
                          await change("Extract component", [
                            {
                              ...scoped,
                              id,
                              title: layerLabel(layer),
                              revision: 0,
                              x:
                                Math.max(...frames.map((f) => f.x + f.width)) +
                                96,
                              lastLayerEdit: undefined,
                            },
                          ], { masters: [...data.masters, id] });
                          close();
                        });
                      }}
                    >
                      Extract layer
                    </button>
                  )}
                </Row>
              )}
              <h3>Library</h3>
              <Row>
                {frames
                  .filter((f) => data.masters.includes(f.id))
                  .map((f) => (
                    <button
                      key={f.id}
                      onClick={() => {
                        select(f.id);
                        selectLayer("");
                      }}
                    >
                      {f.title}
                    </button>
                  ))}
              </Row>
              {[...duplicate.values()]
                .filter((a) => a.length > 1)
                .slice(0, 5)
                .map((a, i) => (
                  <p key={i}>
                    {a.length} matching styles · {a[0]}
                  </p>
                ))}
            </>
          )}
          {tab === "AI design" && (
            <>
              {isTauri() && (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={review}
                    disabled={busy || readOnly}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      void run(async () =>
                        setReview(
                          await invoke<boolean>("canvas_review_mode", {
                            key,
                            enabled,
                          }),
                        ),
                      );
                    }}
                  />
                  Review AI screens and layer edits before saving
                </label>
              )}
              <Row>
                {isTauri() && (
                  <button
                    disabled={busy || readOnly}
                    onClick={() => run(() => pause(!paused))}
                  >
                    {paused ? "Resume writes" : "Pause writes"}
                  </button>
                )}
                {frame && (
                  <button
                    disabled={readOnly}
                    onClick={() =>
                      save("Toggle frame lock", [
                        { ...frame, locked: !frame.locked },
                      ])
                    }
                  >
                    {frame.locked ? "Unlock frame" : "Lock frame"}
                  </button>
                )}
                <select
                  aria-label="Reference screen"
                  value={reference}
                  onChange={(e) => refer(e.target.value)}
                >
                  <option value="">Reference screen</option>
                  {frames.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
                </select>
              </Row>
              <label>
                Import screenshot{" "}
                <input
                  aria-label="Import screenshot"
                  disabled={busy || readOnly}
                  type="file"
                  accept="image/png,image/webp,image/jpeg,image/gif"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file)
                      void run(() => importReference(file), "Reference added");
                    e.target.value = "";
                  }}
                />
              </label>
              <textarea
                className="w-full"
                rows={3}
                placeholder="Describe the change"
                aria-label="Design request"
                value={brief}
                onChange={(e) => describe(e.target.value)}
              />
              {frame && editTarget && (
                <Row>
                  <button
                    className="primary"
                    disabled={!editable || paused || !brief.trim()}
                    onClick={() =>
                      request(editInstruction(frame, [editTarget.id]))
                    }
                  >
                    Edit selected layer
                  </button>
                  <span className="truncate text-content-muted">
                    {layerLabel(editTarget)}
                  </span>
                </Row>
              )}
              <Row>
                {[
                  [
                    "Trace screenshot",
                    "Use canvas_screenshot on the reference image first. Rebuild the screenshot in a new frame with editable text, semantic controls and nested responsive layout. Compare the two screenshots, correct mismatches and keep the original intact.",
                  ],
                  [
                    "Critique & refine",
                    "Read the layers and screenshot. Identify concrete spacing, hierarchy, accessibility and interaction defects. Apply targeted corrections and verify via screenshot, up to two passes. Respect declined changes.",
                  ],
                  ["Redesign", "Redesign just the selection."],
                  [
                    "3 alternatives",
                    "Create three editable alternatives beside the original: a typography-first editorial direction, a dense task-first workspace, and a progressive, guided flow. Vary hierarchy and layout, preserve the project palette, contrast, content and functionality. Keep the source intact.",
                  ],
                  [
                    "Complete flow",
                    frame
                      ? "Create only applicable missing states, using the real screen content, controls, tokens and recovery routes. Preserve the original. Candidates: " +
                        missingStates(frame, frames).join(", ")
                      : "Create missing screens and interactive states for this journey.",
                  ],
                  [
                    "Polish wireframe",
                    "Turn the wireframe into a finished design while preserving layout.",
                  ],
                  [
                    "Apply style",
                    "Apply the reference's visual system consistently to all unlocked screens on this page.",
                  ],
                ].map(([label, instruction]) => (
                  <button
                    key={label}
                    disabled={
                      paused ||
                      (label === "Trace screenshot"
                        ? readOnly || !reference
                        : !editable)
                    }
                    onClick={() => request(instruction)}
                  >
                    {label}
                  </button>
                ))}
              </Row>
              {running && !readOnly && (
                <button
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("vibegrid:cancel-canvas-turn", {
                        detail: running.threadId,
                      }),
                    )
                  }
                >
                  Cancel generation
                </button>
              )}
              <h3>Generation steps</h3>
              {!steps.length && <p>No design writes in this session.</p>}
              {steps.map((step) => (
                <Row key={step.id}>
                  <span className="truncate">{step.title}</span>
                  <small>{step.phase}</small>
                  {step.phase === "Failed" && (
                    <button
                      disabled={readOnly || paused}
                      onClick={() =>
                        request(
                          "Retry the failed section " +
                            step.title +
                            " on " +
                            (step.frameId ?? "this page") +
                            " after checking current content.",
                        )
                      }
                    >
                      Retry
                    </button>
                  )}
                </Row>
              ))}
            </>
          )}
          {tab === "History" && recovery && (
            <>
              <h3>Last AI draft · {recovery.title}</h3>
              <CanvasFramePreview
                workId={work.id}
                frame={recovery}
                fitHeight={168}
              />
              <Row>
                <button
                  disabled={readOnly || busy}
                  onClick={() =>
                    run(async () => {
                      await change("Recover draft", [
                        {
                          ...recovery,
                          id: newCanvasId("frame"),
                          revision: 0,
                          x:
                            Math.max(0, ...frames.map((f) => f.x + f.width)) +
                            96,
                          y: 0,
                        },
                      ]);
                    })
                  }
                >
                  Recover as copy
                </button>
                <button
                  disabled={busy || readOnly}
                  onClick={() =>
                    run(async () => {
                      await lastDraft(key, null);
                      recover(null);
                    })
                  }
                >
                  Discard draft
                </button>
              </Row>
            </>
          )}
          {frame && tab === "History" && (
            <>
              <Row>
                <input
                  placeholder="Version name"
                  aria-label="Version name"
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
                <button
                  disabled={busy || readOnly}
                  onClick={() =>
                    run(async () => {
                      list(
                        (await checkpoint(
                          key,
                          frame,
                          name.trim() || "Checkpoint",
                        )) ?? [],
                      );
                      choose(0);
                      rename("");
                    }, "Saved on this device")
                  }
                >
                  Save version
                </button>
              </Row>
              {prior && (
                <>
                  <select
                    aria-label="Saved version"
                    value={version}
                    onChange={(e) => choose(+e.target.value)}
                  >
                    {past.map((v, i) => (
                      <option key={i} value={i}>
                        {v.name} · {new Date(v.time).toLocaleString()}
                      </option>
                    ))}
                  </select>
                  <details>
                    <summary>
                      Layer changes ·{" "}
                      {versionChanges(prior.frame, frame).length}
                    </summary>
                    {versionChanges(prior.frame, frame).map((c) => (
                      <div key={c.id}>
                        {c.change} · {c.id}
                      </div>
                    ))}
                  </details>
                  <div className="studio-columns">
                    <div>
                      <h3>{prior.name}</h3>
                      <Preview frame={prior.frame} workId={work.id} />
                    </div>
                    <div>
                      <h3>Current</h3>
                      <Preview frame={frame} workId={work.id} />
                    </div>
                  </div>
                  <Row>
                    <button
                      disabled={!editable || busy}
                      onClick={() =>
                        save("Restore version", [
                          { ...prior.frame, x: frame.x, y: frame.y },
                        ])
                      }
                    >
                      Restore screen
                    </button>
                    <button
                      disabled={
                        !editable ||
                        !layer ||
                        !prior.frame.layers.nodes.some(
                          (n) => n.id === layer?.id,
                        )
                      }
                      onClick={() => {
                        if (!layer) return;
                        const before = extractLayersForClipboard(
                            prior.frame.layers,
                            [layer.id],
                          ),
                          now = extractLayersForClipboard(frame.layers, [
                            layer.id,
                          ]);
                        if (!before || !now) return;
                        const ids = new Set(now.nodes.map((n) => n.id));
                        const keep = frame.layers.nodes.filter(
                          (n) => !ids.has(n.id),
                        );
                        const kept = new Set(keep.map((n) => n.id));
                        if (before.nodes.some((n) => kept.has(n.id)))
                          return fail(
                            "Layer structure changed. Restore the full screen instead.",
                          );
                        save("Restore layer", [
                          {
                            ...frame,
                            layers: {
                              ...frame.layers,
                              nodes: [...keep, ...before.nodes],
                            },
                          },
                        ]);
                      }}
                    >
                      Revert selected layer
                    </button>
                    <button
                      disabled={readOnly || busy}
                      onClick={() =>
                        run(async () => {
                          list(
                            (await checkpoint(key, frame, "Approved")) ?? [],
                          );
                          choose(0);
                        }, "Current version approved")
                      }
                    >
                      Approve current
                    </button>
                  </Row>
                </>
              )}
            </>
          )}
          {frame && tab === "Review" && (
            <>
              <CanvasChecks
                key={frame.id + ":" + frame.revision}
                frame={frame}
                sizes={
                  data.breakpoints?.length ? data.breakpoints : [390, 834, 1440]
                }
                show={show}
                apply={save}
                ask={request}
                disabled={!editable || paused}
              />
              <Row>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => run(inspect)}
                >
                  Check screen
                </button>
                {issues && <span>{issues.length} issues</span>}
              </Row>
              {issues === null && <Preview frame={frame} workId={work.id} />}
              {issues?.map((issue, i) => {
                const id = issue.layerId;
                const node = elements.find((n) => n.id === id);
                return (
                  <div
                    key={i}
                    className="flex items-center gap-2 border-b border-stroke py-2"
                  >
                    <button className="item" onClick={() => show(frame, id)}>
                      {issue.message}
                    </button>
                    {node && issue.rule === "overflow" && (
                      <button
                        disabled={!editable}
                        onClick={() =>
                          save("Constrain layer", [
                            {
                              ...frame,
                              layers: {
                                ...frame.layers,
                                nodes: frame.layers.nodes.map((n) =>
                                  n === node
                                    ? styleNode(n, {
                                        "max-width": "100%",
                                        "box-sizing": "border-box",
                                        "overflow-wrap": "anywhere",
                                      })
                                    : n,
                                ),
                              },
                            },
                          ])
                        }
                      >
                        Constrain
                      </button>
                    )}
                    <button
                      disabled={!editable || paused}
                      onClick={() =>
                        request(
                          "Fix " +
                            issue.message +
                            " on layer " +
                            (id ?? "root") +
                            " only.",
                        )
                      }
                    >
                      Ask AI
                    </button>
                  </div>
                );
              })}
            </>
          )}
          {frame && tab === "Code" && (
            <>
              <Row>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const html = await buildCanvasApp(
                        work.id,
                        projectFrames,
                        links,
                        frame.id,
                        false,
                        data.bindings,
                      );
                      previewApp(
                        isTauri()
                          ? htmlArtifactUrl(
                              await invoke<string>("canvas_run_app", { html }),
                            )
                          : html,
                      );
                    })
                  }
                >
                  Run web app
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      saveCanvasApp(
                        await buildCanvasApp(
                          work.id,
                          projectFrames,
                          links,
                          frame.id,
                          false,
                          data.bindings,
                        ),
                        frame.title,
                      ),
                    )
                  }
                >
                  Download HTML
                </button>
                <small>
                  {
                    reachableScreens(
                      projectFrames,
                      links,
                      frame.id,
                      data.bindings,
                    ).length
                  }{" "}
                  of {frames.length} screens · Offline · Starts at {frame.title}
                </small>
              </Row>
              <Row>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      saveCanvasApp(
                        await buildCanvasApp(
                          work.id,
                          projectFrames,
                          links,
                          frame.id,
                          true,
                          data.bindings,
                        ),
                        frame.title + "-review",
                      ),
                    )
                  }
                >
                  Save review copy
                </button>
                {!readOnly && (
                  <label>
                    Load feedback{" "}
                    <input
                      aria-label="Load feedback"
                      type="file"
                      accept=".json"
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (!file) return;
                        notes([]);
                        void run(async () => {
                          if (file.size > 512000)
                            throw Error("Feedback file is too large.");
                          const input = JSON.parse(await file.text());
                          if (
                            input?.version !== 1 ||
                            !Array.isArray(input.notes) ||
                            !input.notes.length ||
                            input.notes.length > 200 ||
                            input.notes.some((n: unknown) => {
                              if (
                                !n ||
                                typeof n !== "object" ||
                                !("id" in n) ||
                                !("text" in n) ||
                                !("revision" in n)
                              )
                                return true;
                              return (
                                typeof n.text !== "string" ||
                                !n.text.trim() ||
                                n.text.length > 1000 ||
                                !Number.isInteger(n.revision) ||
                                !frames.some((f) => f.id === n.id)
                              );
                            })
                          )
                            throw Error(
                              "Choose a feedback file for this page.",
                            );
                          notes(input.notes);
                        });
                      }}
                    />
                  </label>
                )}
              </Row>
              {feedback.map((n, i) => {
                const target = frames.find((f) => f.id === n.id);
                if (!target) return null;
                return (
                  <Row key={i}>
                    <span className="break-all">
                      {target.title}
                      {n.revision !== target.revision
                        ? " (previous revision)"
                        : ""}{" "}
                      · {n.text}
                    </span>
                    <button
                      disabled={busy || readOnly}
                      onClick={() =>
                        run(async () => {
                          if (await comment(n.id, n.text))
                            notes((old) => old.filter((x) => x !== n));
                        })
                      }
                    >
                      Add comment
                    </button>
                  </Row>
                );
              })}
              {app && (
                <iframe
                  title="Running web app"
                  sandbox="allow-scripts"
                  src={isTauri() ? app : undefined}
                  srcDoc={isTauri() ? undefined : app}
                  className="w-full rounded-xl border border-stroke"
                  style={{ height: "44vh" }}
                />
              )}
              <Row>
                {["React", "Tailwind", "HTML", "CSS", "Tokens"].map((f) => (
                  <button
                    key={f}
                    aria-pressed={format === f}
                    onClick={() => language(f)}
                  >
                    {f}
                  </button>
                ))}
                <button
                  disabled={!code}
                  onClick={() => run(() => copy(code), "Copied")}
                >
                  Copy
                </button>
                <button
                  onClick={() => {
                    show(frame, layer?.id);
                    exportCode(frame.id, layer?.id ?? null);
                  }}
                >
                  Export
                </button>
              </Row>
              <div className="studio-columns">
                <Preview frame={scoped} workId={work.id} />
                <pre className="max-h-72 min-w-0 overflow-auto rounded-xl border border-stroke bg-content/5 p-3 text-[11px]">
                  {code || "No " + format + " defined"}
                </pre>
              </div>
              {isTauri() && ["React", "Tailwind"].includes(format) && (
                <CanvasCodeReview
                  key={frame.id + frame.revision + format + layer?.id}
                  workId={work.id}
                  frame={scoped}
                  code={code}
                />
              )}
              <Row>
                <input
                  aria-label="Project component path"
                  className="min-w-0 flex-1"
                  placeholder="src/components/Button.tsx"
                  value={
                    data.mapping[
                      layer?.id ? frame.id + "/" + layer.id : frame.id
                    ] ?? ""
                  }
                  disabled={readOnly}
                  onChange={(e) =>
                    patch({
                      mapping: {
                        ...data.mapping,
                        [layer?.id ? frame.id + "/" + layer.id : frame.id]:
                          e.target.value,
                      },
                    })
                  }
                />
                <button
                  disabled={
                    !editable ||
                    !data.mapping[
                      layer?.id ? frame.id + "/" + layer.id : frame.id
                    ]
                  }
                  onClick={() =>
                    request(
                      "Compare canvas_screenshot with the rendered workspace component at " +
                        data.mapping[
                          layer?.id ? frame.id + "/" + layer.id : frame.id
                        ] +
                        ". Report visual differences and propose a patch for review. Do not write workspace files.",
                    )
                  }
                >
                  Compare implementation
                </button>
              </Row>
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}
