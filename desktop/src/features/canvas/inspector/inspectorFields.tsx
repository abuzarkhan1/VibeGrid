// Reusable inspector field primitives: sections/rows, numeric fields with
// drag-scrubbing and arithmetic input, select/text fields and a perceptual
// color picker (OKHSV area, hue/alpha sliders, Hex/RGB/HSL/OKLCH fields,
// optional eyedropper).

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Pipette } from "../../../shared/ui/icons";
import {
  applyNumericEdit,
  formatCssNumber,
  formatNumber,
  numericLimitsFor,
  parseCssNumber,
  scrubNumericValue,
  type AggregatedValue,
} from "./inspectorValues";
import {
  clamp,
  colorToCss,
  formatHex,
  hueSliderGradient,
  hslToRgb,
  oklchToRgb,
  okhsvToRgb,
  parseColor,
  rgbToHsl,
  rgbToOklch,
  rgbToOkhsv,
  withAlpha,
  type Okhsv,
  type Rgba,
} from "./inspectorColor";

export const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg, rgba(128,128,128,0.35) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.35) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.35) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.35) 75%)",
  backgroundSize: "8px 8px",
  backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0px",
};

export function InspectorSection({
  title,
  children,
  action,
  testId,
  dimmed = false,
  disabled = false,
  onAdd,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  testId?: string;
  /** Nothing set yet: the header is dimmed and clicking it adds a default value. */
  dimmed?: boolean;
  disabled?: boolean;
  onAdd?(): void;
}) {
  const canAdd = dimmed && onAdd !== undefined && !disabled;
  const titleClass =
    "min-w-0 flex-1 truncate text-left text-[11px] font-semibold uppercase tracking-wide transition-colors";
  return (
    <section
      data-inspector-section={testId ?? title.toLowerCase()}
      data-inspector-dimmed={dimmed ? "" : undefined}
      className="border-b border-stroke px-3 py-2.5 last:border-b-0"
    >
      <header
        className={`flex min-h-5 items-center justify-between gap-2 ${
          dimmed ? "" : "mb-2"
        }`}
      >
        {canAdd ? (
          <button
            type="button"
            onClick={onAdd}
            title={`Add ${title.toLowerCase()}`}
            className={`${titleClass} text-content-muted hover:text-content focus-visible:underline focus-visible:outline-none`}
          >
            {title}
          </button>
        ) : (
          <h3 className={`${titleClass} text-content-muted`}>{title}</h3>
        )}
        {dimmed ? null : action}
      </header>
      {dimmed ? null : <div className="flex flex-col gap-2">{children}</div>}
    </section>
  );
}

export function InspectorRow({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-7 min-w-0 items-center gap-1.5">
      {label !== undefined ? (
        <span className="w-14 shrink-0 truncate text-[11px] text-content-muted">{label}</span>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
    </div>
  );
}

export function MiniButton({
  label,
  title,
  pressed,
  disabled,
  testId,
  onClick,
  children,
}: {
  label: string;
  title?: string;
  pressed?: boolean;
  disabled?: boolean;
  testId?: string;
  onClick(event: ReactMouseEvent<HTMLButtonElement>): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-inspector-button={testId}
      title={title ?? label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-6 min-w-6 place-items-center rounded-md px-1 text-[11px] font-medium disabled:opacity-40 ${
        pressed
          ? "bg-accent/15 text-accent"
          : "border border-stroke text-content-muted hover:bg-content/10 hover:text-content"
      }`}
    >
      {children}
    </button>
  );
}

export function CheckboxField({
  label,
  checked,
  indeterminate = false,
  disabled = false,
  testId,
  onChange,
}: {
  label: string;
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  testId?: string;
  onChange(checked: boolean): void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      data-inspector-checkbox={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-7 w-full items-center gap-2 rounded-md text-left text-[12px] text-content disabled:opacity-50"
    >
      <span
        aria-hidden
        className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[4px] border text-[10px] font-semibold leading-none ${
          checked || indeterminate
            ? "border-accent bg-accent/20 text-accent"
            : "border-stroke text-transparent"
        }`}
      >
        {indeterminate ? "–" : "✓"}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Numeric field
// ---------------------------------------------------------------------------

export interface NumericFieldProps {
  label: string;
  property: string;
  value: AggregatedValue;
  disabled?: boolean;
  unit?: string;
  precision?: number;
  onCommit(value: string | null): void;
  ariaLabel?: string;
}

export function NumericField({
  label,
  property,
  value,
  disabled = false,
  unit,
  precision,
  onCommit,
  ariaLabel,
}: NumericFieldProps) {
  const limits = numericLimitsFor(property);
  const display = value.kind === "single" ? value.value : "";
  const [draft, setDraft] = useState<string | null>(null);
  // Mirrors `draft` synchronously so Enter/Escape followed by blur commit (or
  // cancel) exactly once before React re-renders.
  const draftRef = useRef<string | null>(null);
  const [scrub, setScrub] = useState<{ value: number; unit: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrubRef = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
    unit: string;
    current: number;
    moved: boolean;
  } | null>(null);

  const writeDraft = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  useEffect(() => {
    setDraft((current) => {
      if (current === null) return current;
      if (document.activeElement === inputRef.current) return current;
      draftRef.current = null;
      return null;
    });
  }, [display]);

  const shown = scrub
    ? formatCssNumber(scrub.value, scrub.unit, precision ?? 2)
    : draft ?? display;
  const placeholder = value.kind === "mixed" ? "Mixed" : "—";

  const commitDraft = () => {
    const current = draftRef.current;
    if (current === null) return;
    const raw = current.trim();
    writeDraft(null);
    if (raw === "") {
      if (display !== "") onCommit(null);
      return;
    }
    if (value.kind === "mixed" && raw.toLowerCase() === "mixed") return;
    if (raw === display) return;
    const result = applyNumericEdit(value.kind === "single" ? value.value : null, raw, {
      unit: unit ?? "",
      min: limits.min,
      max: limits.max,
      precision: precision ?? 2,
    });
    if (result) onCommit(result.value);
  };

  const onScrubDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    const parsed = parseCssNumber(display);
    const startValue = parsed?.value ?? 0;
    const startUnit = parsed?.unit || unit || "";
    scrubRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startValue,
      unit: startUnit,
      current: startValue,
      moved: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  };

  const onScrubMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const state = scrubRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    if (!state.moved && Math.abs(dx) < 2) return;
    state.moved = true;
    const next = scrubNumericValue(state.startValue, dx, limits.step ?? 1, {
      shift: event.shiftKey,
      alt: event.altKey,
      min: limits.min,
      max: limits.max,
      precision: precision ?? 2,
    });
    state.current = next;
    setScrub({ value: next, unit: state.unit });
  };

  const onScrubEnd = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const state = scrubRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    scrubRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    setScrub(null);
    if (!state.moved) return;
    const text = formatCssNumber(state.current, state.unit, precision ?? 2);
    if (text !== display) onCommit(text);
  };

  return (
    <label
      data-inspector-numeric={property}
      className={`flex h-7 min-w-0 items-center gap-1 rounded-md border border-stroke px-1.5 focus-within:border-accent ${
        disabled ? "opacity-60" : ""
      }`}
    >
      <span
        data-inspector-scrub={property}
        onPointerDown={onScrubDown}
        onPointerMove={onScrubMove}
        onPointerUp={onScrubEnd}
        onPointerCancel={onScrubEnd}
        title={`${ariaLabel ?? label} — drag to adjust`}
        className={`shrink-0 select-none text-[10px] font-medium uppercase tracking-wide text-content-muted ${
          disabled ? "" : "cursor-ew-resize touch-none"
        }`}
      >
        {label}
      </span>
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel ?? `${label} (${property})`}
        disabled={disabled}
        value={shown}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => writeDraft(event.target.value)}
        onFocus={(event) => {
          if (draftRef.current === null) writeDraft(display);
          event.currentTarget.select();
        }}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitDraft();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            writeDraft(null);
            event.currentTarget.blur();
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent p-0 text-right text-[12px] tabular-nums text-content outline-none placeholder:text-content-muted"
      />
    </label>
  );
}

// ---------------------------------------------------------------------------
// Select field
// ---------------------------------------------------------------------------

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function SelectField({
  label,
  value,
  options,
  onCommit,
  disabled = false,
  ariaLabel,
}: {
  label?: string;
  value: AggregatedValue;
  options: readonly (string | SelectOption)[];
  onCommit(value: string | null): void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const normalized: SelectOption[] = options.map((option) =>
    typeof option === "string" ? { value: option, label: option } : option,
  );
  const current = value.kind === "single" ? value.value : "";
  const hasCurrent = normalized.some((option) => option.value === current);
  const placeholder = value.kind === "mixed" ? "Mixed" : "Default";
  return (
    <div className="flex min-h-7 min-w-0 flex-1 items-center gap-1.5">
      {label !== undefined ? (
        <span className="w-14 shrink-0 truncate text-[11px] text-content-muted">{label}</span>
      ) : null}
      <select
        aria-label={ariaLabel ?? label ?? "Style option"}
        disabled={disabled}
        value={current}
        onChange={(event) => {
          const next = event.target.value;
          onCommit(next === "" ? null : next);
        }}
        className="h-7 min-w-0 flex-1 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none focus-visible:border-accent disabled:opacity-60"
      >
        {!current || !hasCurrent ? (
          <option value={current} disabled={value.kind === "mixed"}>
            {current && !hasCurrent ? current : placeholder}
          </option>
        ) : null}
        {normalized.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Text field
// ---------------------------------------------------------------------------

export function TextField({
  label,
  property,
  value,
  placeholder,
  disabled = false,
  mono = false,
  onCommit,
  ariaLabel,
}: {
  label: string;
  property: string;
  value: AggregatedValue;
  placeholder?: string;
  disabled?: boolean;
  mono?: boolean;
  onCommit(value: string | null): void;
  ariaLabel?: string;
}) {
  const display = value.kind === "single" ? value.value : "";
  const [draft, setDraft] = useState<string | null>(null);
  // Mirrors `draft` synchronously so Enter/Escape followed by blur commits
  // (or cancels) exactly once before React re-renders.
  const draftRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const writeDraft = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  useEffect(() => {
    setDraft((current) => {
      if (current === null) return current;
      if (document.activeElement === inputRef.current) return current;
      draftRef.current = null;
      return null;
    });
  }, [display]);

  const commitDraft = () => {
    const current = draftRef.current;
    if (current === null) return;
    const raw = current.trim();
    writeDraft(null);
    if (raw === display) return;
    onCommit(raw === "" ? null : raw);
  };

  return (
    <div
      data-inspector-text={property}
      className={`flex min-h-7 min-w-0 flex-1 items-center gap-1.5`}
    >
      <span className="w-14 shrink-0 truncate text-[11px] text-content-muted">{label}</span>
      <input
        ref={inputRef}
        type="text"
        aria-label={ariaLabel ?? `${label} (${property})`}
        disabled={disabled}
        value={draft ?? display}
        placeholder={value.kind === "mixed" ? "Mixed" : (placeholder ?? "—")}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => writeDraft(event.target.value)}
        onFocus={(event) => {
          if (draftRef.current === null) writeDraft(display);
          event.currentTarget.select();
        }}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitDraft();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            writeDraft(null);
            event.currentTarget.blur();
          }
        }}
        className={`h-7 min-w-0 flex-1 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent disabled:opacity-60 ${
          mono ? "font-mono" : ""
        }`}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Color field + picker popover
// ---------------------------------------------------------------------------

export interface ColorFieldProps {
  label: string;
  value: AggregatedValue;
  disabled?: boolean;
  showLabel?: boolean;
  onCommit(css: string | null): void;
  ariaLabel?: string;
}

export function ColorField({
  label,
  value,
  disabled = false,
  showLabel = true,
  onCommit,
  ariaLabel,
}: ColorFieldProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ left: number; top: number }>({ left: 8, top: 8 });
  const parsed = value.kind === "single" ? parseColor(value.value) : null;

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const openPopover = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    const width = 236;
    const height = 320;
    if (rect) {
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const top =
        rect.bottom + 6 + height > window.innerHeight
          ? Math.max(8, rect.top - height - 6)
          : rect.bottom + 6;
      setAnchor({ left, top });
    }
    setOpen(true);
  };

  const displayValue =
    value.kind === "single"
      ? value.value
      : value.kind === "mixed"
        ? "Mixed"
        : "None";
  return (
    <div data-inspector-color={label} className="flex min-h-7 min-w-0 flex-1 items-center gap-1.5">
      {showLabel ? (
        <span className="w-14 shrink-0 truncate text-[11px] text-content-muted">{label}</span>
      ) : null}
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label={`${ariaLabel ?? `${label} color`} ${displayValue}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPopover())}
        className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-stroke px-1.5 text-left text-[12px] text-content hover:border-content/25 disabled:opacity-60"
      >
        <span
          className="relative size-4 shrink-0 overflow-hidden rounded-[3px] border border-stroke"
          style={CHECKERBOARD_STYLE}
        >
          {parsed ? (
            <span
              className="absolute inset-0"
              style={{ backgroundColor: `rgba(${Math.round(parsed.r * 255)}, ${Math.round(parsed.g * 255)}, ${Math.round(parsed.b * 255)}, ${parsed.a})` }}
            />
          ) : null}
        </span>
        <span className="min-w-0 flex-1 truncate">{displayValue}</span>
      </button>
      {open ? (
        <ColorPickerPopover
          anchor={anchor}
          initial={parsed}
          onClose={() => setOpen(false)}
          onCommit={onCommit}
        />
      ) : null}
    </div>
  );
}

type ColorMode = "hex" | "rgb" | "hsl" | "oklch";

const COLOR_MODES: ReadonlyArray<{ id: ColorMode; label: string }> = [
  { id: "hex", label: "Hex" },
  { id: "rgb", label: "RGB" },
  { id: "hsl", label: "HSL" },
  { id: "oklch", label: "OKLCH" },
];

interface ChannelInputProps {
  label: string;
  testId: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  onCommit(value: number): void;
}

function ChannelInput({
  label,
  testId,
  value,
  min,
  max,
  step = 1,
  decimals = 0,
  onCommit,
}: ChannelInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const formatted = formatNumber(value, decimals);
  useEffect(() => {
    setDraft((current) => {
      if (current === null) return current;
      if (document.activeElement === inputRef.current) return current;
      return null;
    });
  }, [formatted]);

  const commitDraft = () => {
    if (draft === null) return;
    const raw = draft.trim();
    setDraft(null);
    if (raw === "") return;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    const next = clamp(parsed, min, max);
    if (Math.abs(next - value) < 1e-9) return;
    void step;
    onCommit(next);
  };

  return (
    <label className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate text-[10px] text-content-muted">{label}</span>
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        data-color-input={testId}
        aria-label={label}
        value={draft ?? formatted}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => {
          if (draft === null) setDraft(formatted);
          event.currentTarget.select();
        }}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitDraft();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(null);
            event.currentTarget.blur();
          }
        }}
        className="h-6 w-full min-w-0 rounded border border-stroke bg-transparent px-1 text-[11px] tabular-nums text-content outline-none focus-visible:border-accent"
      />
    </label>
  );
}

export function ColorPickerPopover({
  anchor,
  initial,
  onClose,
  onCommit,
}: {
  anchor: { left: number; top: number };
  initial: Rgba | null;
  onClose(): void;
  onCommit(css: string | null): void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const start: Rgba = initial ?? { r: 0, g: 0, b: 0, a: 1 };
  const [color, setColor] = useState<Rgba>(start);
  const [hsv, setHsv] = useState<Okhsv>(() => rgbToOkhsv(start));
  const [mode, setMode] = useState<ColorMode>("hex");
  const colorRef = useRef(color);
  colorRef.current = color;
  const hsvRef = useRef(hsv);
  hsvRef.current = hsv;
  const lastCommittedRef = useRef<string | null>(
    initial ? colorToCss(initial) : null,
  );

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (
        rootRef.current &&
        event.target instanceof Node &&
        rootRef.current.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose]);

  const commit = (next: Rgba) => {
    const css = colorToCss(next);
    if (css === lastCommittedRef.current) return;
    lastCommittedRef.current = css;
    onCommit(css);
  };

  const applyHsv = (next: Okhsv) => {
    setHsv(next);
    setColor(okhsvToRgb(next));
  };

  const applyColor = (next: Rgba) => {
    setColor(next);
    const derived = rgbToOkhsv(next);
    if (derived.s < 1e-4 || derived.v < 1e-4) derived.h = hsvRef.current.h;
    setHsv(derived);
  };

  const areaRef = useRef<HTMLDivElement>(null);
  const areaDragRef = useRef<number | null>(null);
  const updateFromArea = (clientX: number, clientY: number) => {
    const el = areaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const v = 1 - clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    applyHsv({ ...hsvRef.current, s, v });
  };

  const hexDraftSync = formatHex(color, color.a < 0.999);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  // Mirrors `hexDraft` synchronously so Enter/Escape + blur commit once.
  const hexDraftRef = useRef<string | null>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);
  const writeHexDraft = (next: string | null) => {
    hexDraftRef.current = next;
    setHexDraft(next);
  };
  useEffect(() => {
    setHexDraft((current) => {
      if (current === null) return current;
      if (document.activeElement === hexInputRef.current) return current;
      hexDraftRef.current = null;
      return null;
    });
  }, [hexDraftSync]);

  const commitHex = () => {
    const current = hexDraftRef.current;
    if (current === null) return;
    const raw = current.trim();
    writeHexDraft(null);
    const parsed = parseColor(raw);
    if (!parsed) return;
    const next = withAlpha(parsed, parsed.a < 1 ? parsed.a : colorRef.current.a);
    applyColor(next);
    commit(next);
  };

  const hsl = rgbToHsl(color);
  const oklch = rgbToOklch(color);
  const opaqueRgb = `rgb(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)})`;
  const hue = Math.round(hsv.h);

  const EyeDropperCtor = (
    window as unknown as {
      EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> };
    }
  ).EyeDropper;

  const pickFromScreen = async () => {
    if (!EyeDropperCtor) return;
    try {
      const result = await new EyeDropperCtor().open();
      const parsed = parseColor(result.sRGBHex);
      if (!parsed) return;
      const next = withAlpha(parsed, colorRef.current.a);
      applyColor(next);
      commit(next);
    } catch {
      // User cancelled the eyedropper.
    }
  };

  return (
    <div
      ref={rootRef}
      data-canvas-color-picker
      role="dialog"
      aria-label="Color picker"
      className="fixed z-50 w-[236px] rounded-xl border border-stroke bg-surface p-2.5 text-content shadow-raised"
      style={{ left: anchor.left, top: anchor.top }}
    >
      <div
        ref={areaRef}
        data-color-area
        role="slider"
        aria-label="Saturation and brightness"
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        onPointerDown={(event) => {
          event.preventDefault();
          areaDragRef.current = event.pointerId;
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // ignore
          }
          updateFromArea(event.clientX, event.clientY);
        }}
        onPointerMove={(event) => {
          if (areaDragRef.current !== event.pointerId) return;
          updateFromArea(event.clientX, event.clientY);
        }}
        onPointerUp={(event) => {
          if (areaDragRef.current !== event.pointerId) return;
          areaDragRef.current = null;
          try {
            event.currentTarget.releasePointerCapture(event.pointerId);
          } catch {
            // ignore
          }
          updateFromArea(event.clientX, event.clientY);
          commit(colorRef.current);
        }}
        onPointerCancel={() => {
          areaDragRef.current = null;
        }}
        className="relative h-28 w-full cursor-crosshair touch-none overflow-hidden rounded-md border border-stroke"
        style={{
          backgroundColor: `hsl(${hue} 100% 50%)`,
          backgroundImage:
            "linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, rgba(255,255,255,0))",
        }}
      >
        <span
          data-color-area-cursor
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            backgroundColor: `rgba(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${color.a})`,
          }}
        />
      </div>

      <div className="mt-2.5 flex flex-col gap-2">
        <input
          type="range"
          data-color-input="hue"
          aria-label="Hue"
          min={0}
          max={360}
          step={1}
          value={hue}
          onChange={(event) => {
            applyHsv({ ...hsvRef.current, h: Number(event.target.value) });
          }}
          onPointerUp={() => commit(colorRef.current)}
          onKeyUp={() => commit(colorRef.current)}
          onBlur={() => commit(colorRef.current)}
          className="h-3 w-full cursor-pointer appearance-none rounded-full"
          style={{ background: hueSliderGradient() }}
        />
        <div
          className="relative h-3 w-full overflow-hidden rounded-full border border-stroke"
          style={CHECKERBOARD_STYLE}
        >
          <div
            className="absolute inset-0"
            style={{ background: `linear-gradient(to right, transparent, ${opaqueRgb})` }}
          />
          <input
            type="range"
            data-color-input="alpha"
            aria-label="Alpha"
            min={0}
            max={100}
            step={1}
            value={Math.round(color.a * 100)}
            onChange={(event) => {
              applyColor(withAlpha(colorRef.current, Number(event.target.value) / 100));
            }}
            onPointerUp={() => commit(colorRef.current)}
            onKeyUp={() => commit(colorRef.current)}
            onBlur={() => commit(colorRef.current)}
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent"
          />
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-1" role="tablist" aria-label="Color format">
        {COLOR_MODES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            data-color-mode={entry.id}
            aria-selected={mode === entry.id}
            onClick={() => setMode(entry.id)}
            className={`h-6 flex-1 rounded-md text-[11px] font-medium ${
              mode === entry.id
                ? "bg-accent/15 text-accent"
                : "text-content-muted hover:bg-content/10 hover:text-content"
            }`}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="mt-2 flex items-start gap-1.5">
        {mode === "hex" ? (
          <>
            <label className="flex min-w-0 flex-[2] flex-col gap-0.5">
              <span className="text-[10px] text-content-muted">Hex</span>
              <input
                ref={hexInputRef}
                type="text"
                data-color-input="hex"
                aria-label="Hex"
                value={hexDraft ?? hexDraftSync}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => writeHexDraft(event.target.value)}
                onFocus={(event) => {
                  if (hexDraftRef.current === null) writeHexDraft(hexDraftSync);
                  event.currentTarget.select();
                }}
                onBlur={commitHex}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitHex();
                    event.currentTarget.blur();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    writeHexDraft(null);
                    event.currentTarget.blur();
                  }
                }}
                className="h-6 w-full min-w-0 rounded border border-stroke bg-transparent px-1 font-mono text-[11px] text-content outline-none focus-visible:border-accent"
              />
            </label>
            <ChannelInput
              label="Alpha %"
              testId="alpha-percent"
              value={color.a * 100}
              min={0}
              max={100}
              onCommit={(value) => {
                const next = withAlpha(colorRef.current, value / 100);
                applyColor(next);
                commit(next);
              }}
            />
          </>
        ) : null}
        {mode === "rgb" ? (
          <>
            <ChannelInput
              label="R"
              testId="r"
              value={color.r * 255}
              min={0}
              max={255}
              onCommit={(value) => {
                const next = { ...colorRef.current, r: value / 255 };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="G"
              testId="g"
              value={color.g * 255}
              min={0}
              max={255}
              onCommit={(value) => {
                const next = { ...colorRef.current, g: value / 255 };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="B"
              testId="b"
              value={color.b * 255}
              min={0}
              max={255}
              onCommit={(value) => {
                const next = { ...colorRef.current, b: value / 255 };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="A %"
              testId="alpha-percent"
              value={color.a * 100}
              min={0}
              max={100}
              onCommit={(value) => {
                const next = withAlpha(colorRef.current, value / 100);
                applyColor(next);
                commit(next);
              }}
            />
          </>
        ) : null}
        {mode === "hsl" ? (
          <>
            <ChannelInput
              label="H"
              testId="hsl-h"
              value={hsl.h}
              min={0}
              max={360}
              onCommit={(value) => {
                const next = { ...hslToRgb({ ...hsl, h: value }), a: colorRef.current.a };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="S %"
              testId="hsl-s"
              value={hsl.s * 100}
              min={0}
              max={100}
              onCommit={(value) => {
                const next = { ...hslToRgb({ ...hsl, s: value / 100 }), a: colorRef.current.a };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="L %"
              testId="hsl-l"
              value={hsl.l * 100}
              min={0}
              max={100}
              onCommit={(value) => {
                const next = { ...hslToRgb({ ...hsl, l: value / 100 }), a: colorRef.current.a };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="A %"
              testId="alpha-percent"
              value={color.a * 100}
              min={0}
              max={100}
              onCommit={(value) => {
                const next = withAlpha(colorRef.current, value / 100);
                applyColor(next);
                commit(next);
              }}
            />
          </>
        ) : null}
        {mode === "oklch" ? (
          <>
            <ChannelInput
              label="L %"
              testId="oklch-l"
              value={oklch.l * 100}
              min={0}
              max={100}
              decimals={1}
              onCommit={(value) => {
                const next = {
                  ...oklchToRgb({ ...oklch, l: value / 100 }),
                  a: colorRef.current.a,
                };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="C"
              testId="oklch-c"
              value={oklch.c}
              min={0}
              max={0.4}
              decimals={3}
              onCommit={(value) => {
                const next = {
                  ...oklchToRgb({ ...oklch, c: value }),
                  a: colorRef.current.a,
                };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="H"
              testId="oklch-h"
              value={oklch.h}
              min={0}
              max={360}
              onCommit={(value) => {
                const next = {
                  ...oklchToRgb({ ...oklch, h: value }),
                  a: colorRef.current.a,
                };
                applyColor(next);
                commit(next);
              }}
            />
            <ChannelInput
              label="A %"
              testId="alpha-percent"
              value={color.a * 100}
              min={0}
              max={100}
              onCommit={(value) => {
                const next = withAlpha(colorRef.current, value / 100);
                applyColor(next);
                commit(next);
              }}
            />
          </>
        ) : null}
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        {EyeDropperCtor ? (
          <button
            type="button"
            data-color-action="eyedropper"
            title="Pick a color from the screen"
            aria-label="Pick a color from the screen"
            onClick={() => void pickFromScreen()}
            className="grid size-6 place-items-center rounded-md border border-stroke text-content-muted hover:bg-content/10 hover:text-content"
          >
            <Pipette className="size-3" strokeWidth={1.75} />
          </button>
        ) : null}
        <button
          type="button"
          data-color-action="clear"
          onClick={() => {
            onCommit(null);
            onClose();
          }}
          className="h-6 rounded-md px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
        >
          Clear
        </button>
        <span className="flex-1" />
        <button
          type="button"
          data-color-action="done"
          onClick={() => {
            commit(colorRef.current);
            onClose();
          }}
          className="h-6 rounded-md bg-accent/15 px-2.5 text-[11px] font-medium text-accent hover:bg-accent/25"
        >
          Done
        </button>
      </div>
    </div>
  );
}
