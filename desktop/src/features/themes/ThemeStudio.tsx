import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Modal } from "../../shared/ui/Modal";
import { Check, ImagePlus, Sparkles, X } from "../../shared/ui/icons";
import {
  TEXT_HARNESSES,
  hasProbedHarnessAvailability,
  isHarnessAvailable,
  canRunHarnessTextPrompt,
} from "../../integrations/harness";
import { useFileDrop } from "../sessions/hooks/useFileDrop";
import {
  filesFromClipboard,
  revokeAttachment,
} from "../sessions/model/attachments";
import {
  selectedProviderAccountId,
  supportsProviderAccounts,
} from "../providers/model/providerAccounts";
import { Select } from "../settings/ui/settingsSelect";
import type { Attachment, HarnessId } from "../sessions/model/session";
import { resolveColorScheme } from "../settings/model/appearance";
import {
  activate,
  effectiveMode,
  saveTheme,
  useLibrary,
  undoTheme,
} from "./library";
import {
  buildTheme,
  effects,
  starter,
  validName,
  type Mode,
  type Theme,
  type Design,
  type Scene,
} from "./theme";
import {
  generate,
  LOCAL_HINT,
  offline,
  analyzeImage,
  referenceBlobs,
  themeScratchDir,
  type Reference,
} from "./generate";
import { exportTheme } from "./share";
import type { StudioRequest } from "./command";
import { Wallpaper } from "./Wallpaper";
import "./themes.css";

function Preview({
  theme,
  view,
  mode,
}: {
  theme: Theme;
  view: "home" | "chat" | "code";
  mode: Mode;
}) {
  const p = theme.variants[mode];
  return (
    <div className="vg-preview" style={{ background: p.bg, color: p.text }}>
      <Wallpaper
        theme={theme}
        view={view === "home" ? "home" : "chat"}
        mode={mode}
      />
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <span
          className="size-2 rounded-full"
          style={{ background: p.accent }}
        />{" "}
        {theme.name}
      </div>
      {view === "home" ? (
        <div className="m-auto text-center">
          <Sparkles
            className="mx-auto mb-3 size-7"
            style={{ color: p.accent }}
          />
          <strong className="text-lg font-medium tracking-tight">
            What shall we build?
          </strong>
        </div>
      ) : view === "chat" ? (
        <div className="my-auto flex flex-col gap-5 px-3 py-7 text-sm">
          <span
            className="self-end rounded-2xl px-3 py-2"
            style={{ background: p.selection }}
          >
            Check the latest build
          </span>
          <span>
            All tests passed.
            <br />
            <span style={{ color: p.muted }}>Ready for review.</span>
          </span>
        </div>
      ) : (
        <div
          className="my-auto overflow-auto rounded-xl p-4 font-mono text-xs leading-6"
          style={{ background: p.surface }}
        >
          <div style={{ color: p.syntax.comment }}>{"// Preview.ts"}</div>
          <span style={{ color: p.syntax.keyword }}>const </span>status ={" "}
          <span style={{ color: p.syntax.callable }}>check</span>(
          <span style={{ color: p.syntax.string }}>"build"</span>)
          <div style={{ color: p.success }}>+ passed = true</div>
          <div style={{ color: p.danger }}>− failed = false</div>
        </div>
      )}
      <div
        className="flex items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-xs"
        style={{ background: p.surface, borderColor: p.raised, color: p.muted }}
      >
        Ask anything
        <span
          className="grid size-7 place-items-center rounded-full text-base"
          style={{ background: p.accent, color: p.onAccent }}
        >
          ↑
        </span>
      </div>
    </div>
  );
}
export function ThemeStudio({
  request,
  close,
}: {
  request: StudioRequest;
  close: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [refs, setRefs] = useState<Reference[]>([]);
  const [pin, setPin] = useState("");
  const [saved, setSaved] = useState(request.theme);
  const [importing, setImporting] = useState(!!request.imported);
  const [design, setDesign] = useState<Design>(request.theme ?? starter);
  const [mode, setMode] = useState<Mode>(() =>
    resolveColorScheme(effectiveMode()),
  );
  const [view, setView] = useState<"home" | "chat" | "code">("home");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [providers] = useState(() =>
    TEXT_HARNESSES.filter(
      (id) =>
        isTauri() &&
        canRunHarnessTextPrompt(id) &&
        (!hasProbedHarnessAvailability() || isHarnessAvailable(id)),
    ),
  );
  const [provider, setProvider] = useState<HarnessId | "local">(() => {
    return providers.find(isHarnessAvailable) ?? "local";
  });
  const { active, undo } = useLibrary();
  const flight = useRef<AbortController | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const drop = useRef<HTMLDivElement>(null);
  const dropState = useRef({ attachmentsSupported: true, remote: false });
  const draft = useMemo(
    () =>
      saved || (!prompt && !refs.length)
        ? design
        : (offline(prompt, refs, pin) ?? design),
    [saved, design, prompt, refs, pin],
  );
  const current = useMemo(
    () =>
      buildTheme(
        { ...draft, name: validName(draft.name) ? draft.name : "Untitled" },
        saved?.id,
        saved?.revision,
        saved?.seed ?? 204,
      ),
    [draft, saved],
  );
  const dirty = saved && JSON.stringify(current) !== JSON.stringify(saved);
  const applied = !!saved && !importing && active?.id === saved.id;
  const task = useCallback(
    async (label: string, work: (signal: AbortSignal) => Promise<void>) => {
      if (flight.current) return;
      const controller = new AbortController();
      flight.current = controller;
      setBusy(label);
      setError("");
      setMessage("");
      try {
        await work(controller.signal);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (flight.current === controller) {
          flight.current = null;
          setBusy("");
        }
      }
    },
    [],
  );
  const addFiles = useCallback(
    async (files: Blob[], signal: AbortSignal) => {
      if (!files.length || files.length + refs.length > 6)
        throw Error("Use up to six reference images.");
      const next: Reference[] = [];
      for (const file of files) {
        signal.throwIfAborted();
        next.push(await analyzeImage(file));
      }
      if (!signal.aborted) setRefs((r) => [...r, ...next]);
    },
    [refs.length],
  );
  const read = useCallback(
    (get: () => Promise<Attachment[]>) =>
      void task("Reading colors", async (signal) => {
        const list = await get();
        try {
          const blobs = await referenceBlobs(list);
          await addFiles(blobs, signal);
        } finally {
          list.forEach(revokeAttachment);
        }
      }),
    [task, addFiles],
  );
  const dragging = useFileDrop({
    anchor: drop,
    enabled: !busy && !saved,
    state: dropState,
    read,
    onError: setError,
  });
  useEffect(() => {
    return () => {
      flight.current?.abort();
      flight.current = null;
      setBusy("");
    };
  }, [request]);
  const make = () =>
    task("Building variants", async (signal) => {
      const local = provider === "local" ? offline(prompt, refs, pin) : null;
      if (provider === "local" && !local) throw Error(LOCAL_HINT);
      const d =
        provider === "local"
          ? local!
          : await generate(
              {
                harness: provider,
                cwd: await themeScratchDir(),
                providerAccountId: supportsProviderAccounts(provider)
                  ? selectedProviderAccountId(provider, undefined)
                  : undefined,
              },
              prompt,
              refs,
              pin,
              signal,
            );
      signal.throwIfAborted();
      setBusy("Checking contrast");
      const t = buildTheme(d);
      setBusy("Saving theme");
      const item = await saveTheme(t);
      setSaved(item);
      setDesign(item);
      if (item.appearance !== "auto") setMode(item.appearance);
      setMessage("Saved to My Themes");
    });
  const persist = (apply: boolean, copy = false) =>
    task("Saving theme", async () => {
      const item =
        importing || dirty || copy
          ? await saveTheme(current, !importing && !copy, copy)
          : current;
      setSaved(item);
      setDesign(item);
      setImporting(false);
      if (apply) activate(item.id);
      setMessage(apply ? "Theme applied" : "Saved to My Themes");
    });
  const cancel = () => {
    flight.current?.abort();
    flight.current = null;
    setBusy("");
  };
  const surface = view === "home" ? "home" : "chat";
  const scene = design.wallpapers[surface];
  const changeScene = (patch: Partial<Scene>) =>
    setDesign({
      ...design,
      wallpapers: { ...design.wallpapers, [surface]: { ...scene, ...patch } },
    });
  const changeColor = (
    key: "background" | "accent" | "secondary" | "text",
    value: string,
  ) =>
    setDesign({
      ...design,
      colors: {
        ...design.colors,
        [mode]: { ...design.colors[mode], [key]: value },
      },
    });
  const saving = busy === "Saving theme";
  return (
    <Modal
      title={
        importing
          ? "Import theme"
          : saved
            ? "Theme studio"
            : "Build your own theme"
      }
      size="lg"
      fitViewport
      onClose={() => {
        if (!saving) {
          cancel();
          close();
        }
      }}
    >
      <div
        className="vg-studio"
        data-theme-studio
        data-session-drop="theme"
        ref={drop}
        onPaste={(e) => {
          if (saved || busy) return;
          const files = filesFromClipboard(e.clipboardData);
          if (files.length) {
            e.preventDefault();
            e.stopPropagation();
            void task("Reading colors", (s) => addFiles(files, s));
          }
        }}
      >
        <div className="vg-studio-layout">
          <div className="flex min-w-0 flex-col">
            <div className="mb-3 flex flex-wrap justify-between gap-2">
              <div className="vg-tabs">
                {(["home", "chat", "code"] as const).map((v) => (
                  <button
                    type="button"
                    key={v}
                    aria-pressed={view === v}
                    onClick={() => setView(v)}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <div className="vg-tabs">
                {(["light", "dark"] as const).map((m) => (
                  <button
                    type="button"
                    key={m}
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <Preview theme={current} view={view} mode={mode} />
          </div>
          <fieldset disabled={!!busy} className="flex min-w-0 flex-col gap-4">
            {!saved ? (
              <>
                <label>
                  Describe your theme
                  <textarea
                    autoFocus
                    maxLength={2000}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="Midnight blue, warm lanterns and soft rain…"
                  />
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="Reference images"
                  hidden
                  multiple
                  ref={upload}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (files.length)
                      void task("Reading colors", (s) => addFiles(files, s));
                  }}
                />
                <button
                  type="button"
                  className="vg-uploader"
                  data-dragging={dragging}
                  onClick={() => upload.current?.click()}
                >
                  <ImagePlus className="size-5" />
                  Add screenshots or mood board
                </button>
                {!!refs.length && (
                  <div className="flex flex-wrap gap-2">
                    {refs.map((ref, i) => (
                      <div key={ref.src} className="relative">
                        <button
                          type="button"
                          title={i ? "Set as primary" : "Primary reference"}
                          className="overflow-hidden rounded-lg"
                          onClick={() =>
                            setRefs([ref, ...refs.filter((r) => r !== ref)])
                          }
                        >
                          <img
                            className="size-14 object-cover"
                            alt={i ? "Reference" : "Primary reference"}
                            src={ref.src}
                          />
                        </button>
                        <button
                          type="button"
                          aria-label="Remove reference"
                          className="absolute -right-1 -top-1 rounded-full bg-surface p-1"
                          onClick={() => {
                            const remaining = refs.filter((r) => r !== ref);
                            setRefs(remaining);
                            if (
                              pin &&
                              !remaining.some((r) =>
                                r.colors.slice(0, 3).includes(pin),
                              )
                            ) {
                              setPin("");
                            }
                          }}
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {!!refs.length && (
                  <div className="flex flex-wrap items-center gap-2">
                    Pin accent
                    {[
                      ...new Set(refs.flatMap((r) => r.colors.slice(0, 3))),
                    ].map((color) => (
                      <button
                        type="button"
                        key={color}
                        aria-label={color}
                        aria-pressed={pin === color}
                        className="size-6 rounded-full border border-stroke aria-pressed:ring-2"
                        style={{ background: color }}
                        onClick={() => {
                          setPin(pin === color ? "" : color);
                        }}
                      />
                    ))}
                  </div>
                )}
                <div>
                  <span className="text-ui-xs text-content-muted">
                    Generator
                  </span>
                  <Select
                    label="Generator"
                    value={provider}
                    options={[
                      ...providers.map((id) => ({
                        value: id,
                        label: `AI · ${id}`,
                      })),
                      { value: "local", label: "Local · offline" },
                    ]}
                    onChange={(value) => setProvider(value as typeof provider)}
                  />
                </div>
                <p className="text-content-muted">
                  {provider === "local"
                    ? "Understands colors and well-known palettes on this device. AI understands any description."
                    : "Images stay on this device. AI receives your prompt and color swatches."}
                </p>
              </>
            ) : (
              <>
                <label>
                  Theme name
                  <input
                    type="text"
                    maxLength={64}
                    value={design.name}
                    onChange={(e) =>
                      setDesign({ ...design, name: e.target.value })
                    }
                  />
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {(
                    ["background", "accent", "secondary", "text"] as const
                  ).map((k) => (
                    <label className="capitalize" key={k}>
                      {k}
                      <input
                        type="color"
                        value={design.colors[mode][k]}
                        aria-label={`${mode} ${k}`}
                        onChange={(e) => changeColor(k, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
                <div>
                  <span className="text-ui-xs text-content-muted">
                    {surface === "home" ? "Home" : "Chat"} wallpaper
                  </span>
                  <Select
                    label={`${surface === "home" ? "Home" : "Chat"} wallpaper`}
                    value={scene.effect}
                    options={effects.map((effect) => ({
                      value: effect,
                      label:
                        effect === "ascii"
                          ? "ASCII"
                          : effect[0].toUpperCase() + effect.slice(1),
                    }))}
                    onChange={(value) =>
                      changeScene({ effect: value as Scene["effect"] })
                    }
                  />
                </div>
                {scene.effect !== "none" &&
                  (["speed", "density", "opacity"] as const).map((k) => (
                    <label className="flex items-center gap-3" key={k}>
                      <span className="w-16 capitalize">{k}</span>
                      <input
                        className="min-w-0 flex-1"
                        type="range"
                        min="0"
                        max="100"
                        value={scene[k]}
                        onChange={(e) => changeScene({ [k]: +e.target.value })}
                      />
                      <span className="w-7 text-right tabular-nums">
                        {scene[k]}
                      </span>
                    </label>
                  ))}
              </>
            )}
          </fieldset>
        </div>
        <div className="vg-actions">
          <span className="mr-auto" role={error ? "alert" : "status"}>
            {busy || error || (dirty ? "Unsaved changes" : message)}
          </span>
          {busy ? (
            !saving && (
              <button type="button" className="vg-btn" onClick={cancel}>
                Cancel
              </button>
            )
          ) : !saved ? (
            <button
              type="button"
              className="vg-btn vg-primary"
              disabled={!prompt.trim() && !refs.length}
              onClick={make}
            >
              <Sparkles className="size-4" />
              {error ? "Retry" : "Generate"}
            </button>
          ) : (
            <>
              {undo && applied && (
                <button
                  type="button"
                  className="vg-btn"
                  onClick={() => {
                    undoTheme();
                    setMessage("Previous appearance restored");
                  }}
                >
                  Undo
                </button>
              )}
              {!importing && !dirty && (
                <button
                  type="button"
                  className="vg-btn"
                  onClick={() =>
                    void task("Exporting", async () => {
                      if (await exportTheme(saved))
                        setMessage("Theme exported");
                    })
                  }
                >
                  Share
                </button>
              )}
              {!importing && dirty && (
                <button
                  type="button"
                  className="vg-btn"
                  disabled={!validName(design.name)}
                  onClick={() => persist(false, true)}
                >
                  Save as new
                </button>
              )}
              {(importing || dirty) && (
                <button
                  type="button"
                  className="vg-btn"
                  disabled={!validName(design.name)}
                  onClick={() => persist(false)}
                >
                  {importing ? "Add to My Themes" : "Save changes"}
                </button>
              )}
              <button
                type="button"
                className="vg-btn vg-primary"
                disabled={!validName(design.name) || (applied && !dirty)}
                onClick={() => persist(true)}
              >
                {importing ? (
                  "Add & apply"
                ) : dirty ? (
                  "Save & apply"
                ) : applied ? (
                  <>
                    <Check className="size-4" />
                    Applied
                  </>
                ) : (
                  "Apply"
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
