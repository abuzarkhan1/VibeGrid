import { lazy, Suspense, useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, MoreHorizontal, Plus } from "../../shared/ui/icons";
import { Group } from "../settings/ui/settingsPrimitives";
import { openStudio, studioEvent, type StudioRequest } from "./command";
import {
  activate,
  deleteTheme,
  refresh,
  saveTheme,
  startLibrary,
  undoTheme,
  useLibrary,
} from "./library";
import { buildTheme, parseTheme, type Theme } from "./theme";
import { revealTheme } from "./reveal";
import { exportTheme } from "./share";
import { SIGNATURE_ID, signature } from "./signature/definition";
import "./themes.css";

const Studio = lazy(() =>
  import("./ThemeStudio").then((m) => ({ default: m.ThemeStudio })),
);
export function ThemeHost() {
  const [request, setRequest] = useState<StudioRequest>();
  const [openId, setOpenId] = useState(0);
  useEffect(() => {
    const stop = startLibrary();
    const open = (event: Event) => {
      setRequest((event as CustomEvent<StudioRequest>).detail);
      setOpenId((id) => id + 1);
    };
    window.addEventListener(studioEvent, open);
    return () => {
      stop();
      window.removeEventListener(studioEvent, open);
    };
  }, []);
  return request ? (
    <Suspense fallback={null}>
      <Studio
        key={openId}
        request={request}
        close={() => setRequest(undefined)}
      />
    </Suspense>
  ) : null;
}
function Thumbnail({ theme }: { theme: Theme }) {
  return (
    <span
      aria-hidden
      className="flex h-16 w-full overflow-hidden rounded-lg border border-stroke"
    >
      {[theme.variants.light, theme.variants.dark].map((p) => (
        <span
          key={p.bg}
          className="relative flex flex-1 flex-col items-start justify-center gap-1.5 overflow-hidden px-3"
          style={{ background: p.bg }}
        >
          {theme.wallpapers.home.effect !== "none" ? (
            <svg
              className="absolute inset-0 size-full"
              style={{
                color: p.accent,
                opacity: theme.wallpapers.home.opacity / 150,
              }}
            >
              {Array.from({ length: 18 }, (_, i) => (
                <circle
                  key={i}
                  cx={((i * 29 + theme.seed) % 101) + "%"}
                  cy={((i * 17 + theme.seed) % 101) + "%"}
                  r="1.2"
                  fill="currentColor"
                />
              ))}
            </svg>
          ) : null}
          <span
            className="h-1 w-2/3 rounded-full"
            style={{ background: p.text }}
          />
          <span
            className="h-1 w-full rounded-full"
            style={{ background: p.muted }}
          />
          <span
            className="h-2 w-1/2 rounded-full"
            style={{ background: p.accent }}
          />
        </span>
      ))}
    </span>
  );
}
function DesignCard({
  name,
  note,
  look,
  on,
  disabled,
  onPick,
}: {
  name: string;
  note?: string;
  look: "signature" | "classic";
  on: boolean;
  disabled: boolean;
  onPick: (event: MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      className="vg-design"
      data-look={look}
      aria-label={name}
      aria-pressed={on}
      disabled={disabled}
      onClick={(event) => {
        if (!on) onPick(event);
      }}
    >
      <span aria-hidden className="vg-design-art">
        {(["light", "dark"] as const).map((mode) => (
          <span key={mode} className="vg-design-half" data-mode={mode}>
            <span className="vg-design-rail" />
            <span className="vg-design-title" />
            <span className="vg-design-box" />
          </span>
        ))}
      </span>
      <span className="vg-design-foot">
        <span className="truncate">{name}</span>
        {note && <span className="vg-design-note">{note}</span>}
        <span className="vg-design-check">{on && <Check className="size-3" />}</span>
      </span>
    </button>
  );
}
export function MyThemes() {
  const { themes, active, undo, error } = useLibrary();
  const [more, setMore] = useState("");
  const [confirm, setConfirm] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function run(fn: () => Promise<void>) {
    setPending(true);
    setNotice("");
    try {
      await fn();
      setMore("");
      setConfirm("");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  }
  const item = themes.find((t) => t.id === more);
  return (
    <Group
      id="my-themes"
      title="My Themes"
      layout="cards"
      action={
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            className="vg-btn"
            onClick={() => openStudio()}
          >
            <Plus className="size-3.5" />
            Create theme
          </button>
          <button
            type="button"
            className="vg-btn"
            onClick={() => input.current?.click()}
          >
            Import
          </button>
          <input
            type="file"
            hidden
            aria-label="Import theme"
            ref={input}
            accept=".json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file)
                void run(async () => {
                  if (file.size > 65536) throw Error("Theme exceeds 64 KiB.");
                  openStudio({
                    theme: parseTheme(await file.text()),
                    imported: true,
                  });
                });
            }}
          />
        </div>
      }
    >
      <div data-theme-library className="flex flex-wrap items-center gap-2">
        <div className="vg-designs">
          <DesignCard
            name={signature.name}
            note="Default"
            look="signature"
            on={active === signature}
            disabled={pending}
            onPick={(event) => revealTheme(() => activate(SIGNATURE_ID), event)}
          />
          <DesignCard
            name="Classic"
            look="classic"
            on={!active}
            disabled={pending}
            onPick={(event) => revealTheme(() => activate(null), event)}
          />
        </div>
        {active && active !== signature && (
          <span className="min-w-0 truncate text-xs">{active.name}</span>
        )}
        {undo && (
          <button type="button" className="vg-btn ml-auto" onClick={undoTheme}>
            Undo
          </button>
        )}
      </div>
      {!!themes.length && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,155px),1fr))] gap-2">
          {themes.map((t) => (
            <div
              className="vg-theme-card"
              data-active={active?.id === t.id}
              key={t.id}
            >
              <button
                type="button"
                disabled={pending}
                aria-label={"Apply " + t.name}
                aria-pressed={active?.id === t.id}
                onClick={(event) => {
                  if (active?.id !== t.id) revealTheme(() => activate(t.id), event);
                }}
              >
                <Thumbnail theme={t} />
              </button>
              <div className="flex items-center gap-1">
                {active?.id === t.id && <Check className="size-3.5 shrink-0" />}
                <button
                  type="button"
                  className="flex-1 truncate text-left text-ui-sm font-medium"
                  title={"Edit " + t.name}
                  onClick={() => openStudio({ theme: t })}
                >
                  {t.name}
                </button>
                <button
                  type="button"
                  aria-expanded={more === t.id}
                  className="grid size-6 place-items-center rounded-md hover:bg-content/10"
                  aria-label={"Manage " + t.name}
                  onClick={() => {
                    setMore(more === t.id ? "" : t.id);
                    setConfirm("");
                  }}
                >
                  <MoreHorizontal className="size-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {item && (
        <fieldset
          disabled={pending}
          className="flex flex-wrap items-center gap-1.5 text-xs"
        >
          <strong>{item.name}</strong>
          <button
            type="button"
            className="vg-btn"
            onClick={() => openStudio({ theme: item })}
          >
            Edit / rename
          </button>
          <button
            type="button"
            className="vg-btn"
            onClick={() =>
              void run(async () => {
                await saveTheme(
                  buildTheme(
                    { ...item, name: item.name.slice(0, 57) + " copy" },
                    item.id,
                    item.revision,
                    item.seed,
                  ),
                  false,
                  true,
                );
              })
            }
          >
            Duplicate
          </button>
          <button
            type="button"
            className="vg-btn"
            onClick={() =>
              void run(async () => {
                if (await exportTheme(item)) setNotice("Theme exported");
              })
            }
          >
            Share
          </button>
          <button
            type="button"
            className="vg-btn text-danger-fg"
            onClick={() =>
              confirm === item.id
                ? void run(() => deleteTheme(item))
                : setConfirm(item.id)
            }
          >
            {confirm === item.id ? "Confirm delete" : "Delete"}
          </button>
        </fieldset>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={() => void refresh()}>
            Retry
          </button>
        </p>
      )}
      {notice && (
        <p role="status" className="text-ui-sm">
          {notice}
        </p>
      )}
    </Group>
  );
}
