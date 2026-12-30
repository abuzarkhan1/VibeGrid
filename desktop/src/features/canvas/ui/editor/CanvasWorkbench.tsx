import { canLink, refreshInstance } from "../../model/canvasInstances";
import { newCanvasId } from "../../model/canvasIds";
import { extractLayerSubtree } from "../../model/canvasSelection";
import { useEffect, useMemo, useState } from "react";
import type { CanvasWork, DesignFrame } from "../../model/types";
import { layerLabel } from "../../model/canvasSelection";
import { designSystem, mergePart } from "../../model/canvasIntelligence";
import { designMemory } from "../../model/canvasStudioStore";
import { styleNode, type StudioData } from "../../model/canvasStudio";
import {
  CANVAS_SHORTCUTS,
  formatShortcutKeys,
} from "../../model/canvasShortcuts";

export function SystemLibrary({
  data,
  patch,
  pageFrames,
  work,
  frame,
  layerId,
  apply,
  disabled,
}: {
  work: CanvasWork;
  data: StudioData;
  patch: (s: Partial<StudioData>) => void;
  pageFrames: DesignFrame[];
  frame: DesignFrame;
  layerId?: string;
  apply: (
    label: string,
    frames: DesignFrame[],
    studio?: Partial<StudioData>,
  ) => Promise<void>;
  disabled: boolean;
}) {
  const instances = data.instances ?? [];
  const all = useMemo(
    () => work.pages.flatMap((p) => p.frames.filter((f) => !f.hidden)),
    [work],
  );
  const system = useMemo(() => designSystem(all), [all]);
  const [id, choose] = useState(""),
    [part, pick] = useState(""),
    [note, tell] = useState("");
  const from = all.find((f) => f.id === id);
  const parent = frame.layers.nodes.find((n) => n.id === layerId);
  const canNest =
    parent?.type === "element" &&
    [
      "div",
      "article",
      "section",
      "header",
      "footer",
      "aside",
      "main",
      "nav",
      "li",
    ].includes(parent.tag);
  const [memory, remember] = useState("");
  useEffect(() => {
    void designMemory(work.id)
      .then((m) => remember(m ?? ""))
      .catch((e) => tell(String(e)));
  }, [work.id]);
  const save = (v: string) =>
    void designMemory(work.id, v)
      .then(() => {
        remember(v);
        tell(v ? "Saved for future design turns" : "Memory cleared");
      })
      .catch((e) => tell(String(e)));
  return (
    <>
      <div className="vg-row">
        <button
          className="primary"
          disabled={disabled}
          onClick={() => save(JSON.stringify(system))}
        >
          {memory ? "Refresh design memory" : "Remember design system"}
        </button>
        {memory && (
          <button disabled={disabled} onClick={() => save("")}>
            Forget
          </button>
        )}
        <small role="status">{note}</small>
      </div>
      <div className="vg-row">
        <select
          aria-label="Source screen"
          value={id}
          onChange={(e) => {
            choose(e.target.value);
            pick("");
          }}
        >
          <option value="">Reuse from screen</option>
          {all.map((f) => (
            <option value={f.id} key={f.id}>
              {f.title}
            </option>
          ))}
        </select>
        {from && (
          <>
            <select
              aria-label="Source component"
              value={part}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">Choose component</option>
              {from.layers.nodes
                .filter((n) => n.type === "element")
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {layerLabel(n)}
                  </option>
                ))}
            </select>
            <button
              disabled={!part || disabled}
              onClick={() =>
                void apply("Insert component", [
                  mergePart(frame, from, part, canNest ? layerId : undefined),
                ]).catch((e) => tell(String(e)))
              }
            >
              {canNest ? "Nest in selection" : "Insert in screen"}
            </button>
            {pageFrames.includes(from) &&
              canLink(from.id, frame.id, data.bindings, instances) && (
                <button
                  disabled={disabled || !part}
                  onClick={async () => {
                    const root = newCanvasId("instance");
                    try {
                      await apply("Insert linked component", [
                        mergePart(
                          frame,
                          from,
                          part,
                          canNest ? layerId : undefined,
                          root,
                        ),
                      ], {
                        autoSync: true,
                        instances: [
                          ...instances,
                          {
                            root,
                            target: frame.id,
                            source: from.id,
                            part,
                            overrides: [],
                          },
                        ],
                      });
                      tell("Linked · automatic sync enabled");
                    } catch (e) {
                      tell(String(e));
                    }
                  }}
                >
                  Insert linked
                </button>
              )}
          </>
        )}
      </div>
      {instances
        .filter((i) => i.target === frame.id)
        .map((i) => {
          const source = pageFrames.find((f) => f.id === i.source);
          const tree = extractLayerSubtree(frame.layers, i.root);
          if (!tree) return null;
          const local =
            layerId && tree.tree.nodes.some((n) => n.id === layerId)
              ? layerId
              : undefined;
          return (
            <div key={i.root} className="vg-row">
              <strong>
                {source?.title ?? "Missing source"} · {i.part}
              </strong>
              {source && (
                <button
                  disabled={disabled}
                  onClick={() =>
                    void apply("Refresh component", [
                      refreshInstance(frame, source, i),
                    ]).catch((e) => tell(String(e)))
                  }
                >
                  Refresh instance
                </button>
              )}
              {local && (
                <button
                  disabled={disabled}
                  aria-pressed={i.overrides.includes(local)}
                  onClick={() =>
                    patch({
                      instances: instances.map((x) =>
                        x !== i
                          ? x
                          : {
                              ...i,
                              overrides: i.overrides.includes(local)
                                ? i.overrides.filter((k) => k !== local)
                                : [...i.overrides, local],
                            },
                      ),
                    })
                  }
                >
                  Keep local properties
                </button>
              )}
              <button
                disabled={disabled}
                onClick={() =>
                  patch({ instances: instances.filter((x) => x !== i) })
                }
              >
                Detach
              </button>
            </div>
          );
        })}
      {Object.entries(system).map(([name, list]) => (
        <div key={name}>
          <h3>{name}</h3>
          <div className="vg-row">
            {list.map(([v, n]) => (
              <span
                className="inline-flex max-w-full items-center gap-2 truncate rounded-lg border border-stroke px-2 py-1"
                key={v}
              >
                {name === "Colors" && (
                  <i
                    className="size-3 rounded-full"
                    style={{ backgroundColor: v }}
                  />
                )}
                <span className="truncate">{v}</span>
                <small>×{n}</small>
              </span>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
const fields: Record<string, string[]> = {
  display: ["flex", "grid", "block", "inline-flex"],
  "flex-direction": ["row", "column", "row-reverse", "column-reverse"],
  "justify-content": [
    "start",
    "center",
    "space-between",
    "space-around",
    "end",
  ],
  "align-items": ["stretch", "start", "center", "end", "baseline"],
  "flex-wrap": ["wrap", "nowrap"],
  position: ["relative", "absolute", "sticky", "static"],
  "text-transform": ["uppercase", "lowercase", "capitalize", "none"],
  "text-align": ["left", "center", "right", "justify"],
  overflow: ["auto", "hidden", "visible", "scroll"],
};
const props = [
  "grid-template-columns",
  "grid-template-rows",
  "grid-column",
  "grid-row",
  "gap",
  "padding",
  "top",
  "left",
  "right",
  "bottom",
  "width",
  "height",
  "min-width",
  "max-width",
  "transform",
  "flex",
  "font-family",
  "font-size",
  "font-weight",
  "letter-spacing",
  "line-height",
  "color",
  "background-color",
  "border-radius",
  "box-shadow",
];
export function BatchLayout({
  frame,
  ids,
  apply,
  disabled,
}: {
  frame: DesignFrame;
  ids: string[];
  apply: (label: string, frames: DesignFrame[]) => Promise<void>;
  disabled: boolean;
}) {
  const [values, set] = useState<Record<string, string>>({});
  const [note, tell] = useState("");
  const targets = frame.layers.nodes.filter(
    (n) => n.type === "element" && ids.includes(n.id),
  );
  function draft(prop: string, value: string) {
    set((v) => ({ ...v, [prop]: value }));
  }
  const entries = Object.entries(values).filter(([, v]) => v.trim());
  return (
    <details>
      <summary className="cursor-pointer">
        Layout & typography · {targets.length} layers
      </summary>
      <div className="vg-inspector">
        {[...Object.keys(fields), ...props].map((prop) => (
          <label key={prop}>
            {prop}
            {fields[prop] ? (
              <select
                value={values[prop] ?? ""}
                onChange={(e) => draft(prop, e.target.value)}
              >
                <option value="">Unchanged</option>
                {fields[prop].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            ) : (
              <input
                placeholder={
                  prop === "grid-template-columns" ? "1fr 1fr" : "Unchanged"
                }
                value={values[prop] ?? ""}
                onChange={(e) => draft(prop, e.target.value)}
              />
            )}
          </label>
        ))}
      </div>
      <div className="vg-row">
        <button
          onClick={() =>
            set({ position: "absolute", left: "0", right: "0", width: "auto" })
          }
        >
          Pin both edges
        </button>
        <button onClick={() => set({ position: "sticky", top: "0" })}>
          Sticky top
        </button>
        <button
          onClick={() => set({ position: "sticky", bottom: "0", top: "auto" })}
        >
          Sticky bottom
        </button>
        <button
          onClick={() =>
            set({
              position: "absolute",
              left: "50%",
              right: "auto",
              transform: "translateX(-50%)",
            })
          }
        >
          Center horizontally
        </button>
        <button
          onClick={() =>
            set({ position: "absolute", left: "auto", right: "0", top: "0" })
          }
        >
          Pin top right
        </button>
        <button
          onClick={() =>
            set({
              display: "grid",
              "grid-template-columns":
                "repeat(auto-fit,minmax(min(220px,100%),1fr))",
              gap: "16px",
            })
          }
        >
          Fluid grid
        </button>
        <button
          className="primary"
          disabled={disabled || !entries.length || !targets.length}
          onClick={() => {
            const invalid = entries.find(
              ([k, v]) => !CSS.supports(k, v) || /[;{}]|url\s*\(/i.test(v),
            );
            if (invalid) {
              tell("Check " + invalid[0]);
              return;
            }
            const changes = Object.fromEntries(entries);
            void apply("Style selected layers", [
              {
                ...frame,
                layers: {
                  ...frame.layers,
                  nodes: frame.layers.nodes.map((n) =>
                    targets.some((t) => t.id === n.id)
                      ? styleNode(n, changes)
                      : n,
                  ),
                },
              },
            ]).catch((e) => tell(String(e)));
          }}
        >
          Apply properties
        </button>
        {note}
      </div>
    </details>
  );
}
export function ShortcutEditor({
  data,
  patch,
}: {
  data: StudioData;
  patch: (s: Partial<StudioData>) => void;
}) {
  const [note, tell] = useState("");
  return (
    <details>
      <summary className="cursor-pointer">Custom shortcuts</summary>
      <small role="status">
        {note || "Select a command and press a shortcut. Backspace resets it."}
      </small>
      {CANVAS_SHORTCUTS.filter(
        (c) => ![/opacity/, /nudge/, /resize/].some((r) => r.test(c.action)),
      ).map((c, i) => (
        <div key={i} className="vg-row justify-between py-1">
          <span>{c.label}</span>
          <button
            aria-label={"Shortcut for " + c.label}
            onKeyDown={(e) => {
              if (
                ["Escape", "Tab", "Shift", "Alt", "Meta", "Control"].includes(
                  e.key,
                )
              )
                return;
              e.preventDefault();
              e.stopPropagation();
              const shortcuts = { ...data.shortcuts };
              if (e.key === "Backspace") delete shortcuts[c.action];
              else {
                if (!/^[a-z0-9]$/i.test(e.key)) {
                  tell("Use a letter or number");
                  return;
                }
                const key = chord(e);
                if (
                  CANVAS_SHORTCUTS.some(
                    (d) =>
                      d.action !== c.action &&
                      (shortcuts[d.action] ?? d.keys).toLowerCase() ===
                        key.toLowerCase(),
                  )
                ) {
                  tell("Already assigned");
                  return;
                }
                shortcuts[c.action] = key;
              }
              patch({ shortcuts });
              tell("Saved");
            }}
          >
            {formatShortcutKeys(data.shortcuts?.[c.action] ?? c.keys)}
          </button>
        </div>
      ))}
    </details>
  );
}
export function chord(e: {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  key: string;
}) {
  return [
    e.metaKey || e.ctrlKey ? "Mod" : "",
    e.altKey ? "Alt" : "",
    e.shiftKey ? "Shift" : "",
    e.key.toUpperCase(),
  ]
    .filter(Boolean)
    .join("+");
}
