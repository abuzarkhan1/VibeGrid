import { createContext, useContext, type ReactNode } from "react";
import { playCue } from "../model/sounds";

export const settingDomId = (id: string) => `setting-${id}`;

export const RevealedSetting = createContext<string | null>(null);

export function PageHeader({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <header className="border-b border-stroke pb-6">
      <h1 className="text-[25px] font-semibold leading-tight tracking-[-0.02em] text-content">
        {title}
      </h1>
      {description ? (
        <p className="mt-2 max-w-[84ch] text-ui leading-relaxed text-content-muted">
          {description}
        </p>
      ) : null}
    </header>
  );
}

export function Group({
  id,
  title,
  description,
  action,
  layout = "rows",
  children,
}: {
  id?: string;
  title: ReactNode;
  description?: string;
  action?: ReactNode;
  layout?: "rows" | "cards";
  children: ReactNode;
}) {
  const revealed = useContext(RevealedSetting);
  const flash = id != null && revealed === id;

  return (
    <section
      id={id ? settingDomId(id) : undefined}
      data-setting-id={id}
      className="settings-group mt-6 grid grid-cols-1 items-start gap-3 @min-[800px]/settings:grid-cols-[minmax(12rem,0.34fr)_minmax(0,1fr)] @min-[800px]/settings:gap-8"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 @min-[800px]/settings:flex-col @min-[800px]/settings:justify-start @min-[800px]/settings:pt-3.5">
        <div className="min-w-0 flex-[1_1_12rem] [overflow-wrap:anywhere] @min-[800px]/settings:w-full @min-[800px]/settings:flex-none">
          <h2 className="text-ui-lg font-semibold text-content">{title}</h2>
          {description ? (
            <p className="mt-1.5 max-w-xs text-ui-sm leading-relaxed text-content-muted">
              {description}
            </p>
          ) : null}
        </div>
        {action ? <div className="min-w-0 max-w-full">{action}</div> : null}
      </div>
      <div
        className={`@container/setting min-w-0 rounded-xl transition-colors ${
          layout === "cards"
            ? "settings-stack grid grid-cols-1 gap-3"
            : `settings-surface overflow-hidden border ${flash ? "border-accent/60" : "border-stroke"}`
        } ${flash ? "bg-accent/10" : ""}`}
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
      className={`settings-row flex items-center gap-5 border-b border-stroke px-3 py-3.5 transition-colors last:border-b-0 ${
        flash ? "bg-accent/10" : ""
      }`}
    >
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <div className="text-ui font-medium text-content">{label}</div>
        {description ? (
          <p className="mt-1 text-ui-sm leading-relaxed text-content-muted">
            {description}
          </p>
        ) : null}
      </div>
      <div className="settings-row-control flex min-w-0 max-w-[60%] shrink-0 flex-wrap items-center justify-end gap-2 empty:hidden">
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
