import { createContext, useContext, type ReactNode } from "react";
import { playCue } from "../model/sounds";

export const settingDomId = (id: string) => `setting-${id}`;

/** The row or group Settings just jumped to, so it can flash where you landed. */
export const RevealedSetting = createContext<string | null>(null);

export function PageHeader({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <header className="border-b border-content/10 pb-7">
      <h1 className="text-[25px] font-semibold leading-tight tracking-[-0.02em] text-content">
        {title}
      </h1>
      {description ? (
        <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-content-muted">
          {description}
        </p>
      ) : null}
    </header>
  );
}

/**
 * A titled section of related settings. Wide settings panes put the topic
 * beside its controls; narrow panes keep the same reading order in one column.
 */
export function Group({
  id,
  title,
  description,
  action,
  children,
}: {
  /** Matches a `SETTINGS_INDEX` id when the whole card is the search target. */
  id?: string;
  title: ReactNode;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const revealed = useContext(RevealedSetting);
  const flash = id != null && revealed === id;

  return (
    <section
      id={id ? settingDomId(id) : undefined}
      data-setting-id={id}
      className="settings-group grid gap-3 border-b border-content/10 py-7 last:border-b-0 @min-[720px]/settings:grid-cols-[minmax(0,0.34fr)_minmax(0,1fr)] @min-[720px]/settings:gap-8"
    >
      <div className="flex items-start gap-4 @min-[720px]/settings:pt-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold text-content">{title}</h2>
          {description ? (
            <p className="mt-1.5 max-w-xs text-[12px] leading-relaxed text-content-muted">
              {description}
            </p>
          ) : null}
        </div>
        {action ? <div className="shrink-0 pb-0.5">{action}</div> : null}
      </div>
      <div
        className={`min-w-0 overflow-hidden rounded-lg transition-colors ${
          flash ? "bg-accent/10" : ""
        }`}
      >
        {children}
      </div>
    </section>
  );
}

export function Row({
  id,
  label,
  description,
  children,
}: {
  /** Matches a `SETTINGS_INDEX` id so search can scroll here. */
  id?: string;
  label: ReactNode;
  description?: string;
  children?: ReactNode;
}) {
  const revealed = useContext(RevealedSetting);
  const flash = id != null && revealed === id;

  return (
    <div
      id={id ? settingDomId(id) : undefined}
      data-setting-id={id}
      className={`settings-row flex items-start gap-6 border-b border-content/8 px-3 py-3.5 transition-colors last:border-b-0 ${
        flash ? "bg-accent/10" : ""
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-content">{label}</div>
        {description ? (
          <p className="mt-1 text-[12px] leading-relaxed text-content-muted">
            {description}
          </p>
        ) : null}
      </div>
      <div className="settings-row-control flex min-w-0 max-w-[60%] shrink-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}

export function Toggle({
  label,
  on,
  onChange,
  disabled = false,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      disabled={disabled}
      onClick={() => {
        onChange(!on);
        playCue("switch");
      }}
      className={`setting-switch relative h-5 w-8 shrink-0 rounded-full motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        on ? "bg-accent" : "bg-content/20"
      }`}
    >
      <span
        className={`absolute left-0.5 top-0.5 size-4 rounded-full shadow-sm motion-safe:transition-transform ${
          on ? "translate-x-3 bg-accent-foreground" : "bg-white"
        }`}
      />
    </button>
  );
}
