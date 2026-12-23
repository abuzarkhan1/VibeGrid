import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Popover } from "../../../shared/ui/Popover";
import { RotateCcw, SlidersHorizontal, X } from "../../../shared/ui/icons";
import {
  defaults,
  limits,
  options,
  type useComposerDesign,
} from "../model/composerDesign";
import "./composerDesign.css";

type Editor = ReturnType<typeof useComposerDesign>;
type Field = RefObject<HTMLTextAreaElement | null>;
const DESIGNER_MIN_HEIGHT = 190;
const formats = [
  ["Bold", "B", "**"],
  ["Italic", "I", "*"],
  ["Code", "<>", "`"],
  ["Strikethrough", "S", "~~"],
  ["Heading", "H", "# "],
  ["Quote", "❞", "> "],
  ["List", "•", "- "],
] as const;

export function formatSelection(el: HTMLTextAreaElement, mark: string) {
  if (el.disabled || el.readOnly) return;
  const { value, selectionStart: start, selectionEnd: end } = el;
  const block = mark.endsWith(" ");
  const from =
    block && start > 0 ? value.lastIndexOf("\n", start - 1) + 1 : start;
  const selected = value.slice(from, end);
  const wrapped =
    !block &&
    from >= mark.length &&
    value.slice(from - mark.length, from) === mark &&
    value.startsWith(mark, end);
  let oddSurround = true;
  if (mark === "*" && wrapped) {
    let left = 0;
    while (from - left - 1 >= 0 && value[from - left - 1] === "*") left += 1;
    let right = 0;
    while (end + right < value.length && value[end + right] === "*") right += 1;
    oddSurround = left % 2 === 1 && right % 2 === 1;
  }
  const unwrap = wrapped && oddSurround;
  const lines = selected.split("\n");
  const remove = lines.every((line) => line.startsWith(mark));
  const replacement = block
    ? lines
        .map((line) => (remove ? line.slice(mark.length) : mark + line))
        .join("\n")
    : unwrap
      ? selected
      : mark + selected + mark;
  const left = unwrap ? from - mark.length : from;
  el.focus({ preventScroll: true });
  el.setSelectionRange(left, unwrap ? end + mark.length : end);
  if (!document.execCommand?.("insertText", false, replacement)) {
    el.setRangeText(replacement, left, unwrap ? end + mark.length : end, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const offset = block || unwrap ? 0 : mark.length;
  el.setSelectionRange(
    block && start === end ? left + replacement.length : left + offset,
    left + replacement.length - offset,
  );
}

export function FormatBar({
  field,
  disabled,
}: {
  field: Field;
  disabled: boolean;
}) {
  return (
    <div className="cd-format" role="group" aria-label="Format message">
      {formats.map(([name, glyph, mark]) => (
        <button
          type="button"
          key={name}
          title={name}
          aria-label={name}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (field.current) {
              formatSelection(field.current, mark);
            }
          }}
        >
          {glyph}
        </button>
      ))}
    </div>
  );
}

export function ComposerDesigner({
  editor,
  field,
  box,
}: {
  editor: Editor;
  field: Field;
  box: RefObject<HTMLDivElement | null>;
}) {
  const { design: d, preview, setPreview, apply } = editor;
  const anchor = useRef<HTMLButtonElement>(null);
  const [gap, setGap] = useState(10);
  const open = !!preview;
  useLayoutEffect(() => {
    const shell = box.current;
    if (!open || !shell) return;
    function measure() {
      if (!anchor.current || !box.current) return;
      const rect = anchor.current.getBoundingClientRect();
      const bounds = box.current.getBoundingClientRect();
      const above = rect.top >= DESIGNER_MIN_HEIGHT;
      setGap(
        10 +
          Math.max(
            0,
            above ? rect.top - bounds.top : bounds.bottom - rect.bottom,
          ),
      );
    }
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [open, box, d.toolbar]);
  const [section, setSection] = useState("Layout");
  const [error, setError] = useState(false);
  const close = () => setPreview(null);
  const change = (patch: Partial<typeof d>) => setPreview({ ...d, ...patch });
  function choice(key: keyof typeof options, label: string) {
    return (
      <div className="cd-row">
        <span>{label}</span>
        <div className="cd-segments" role="group" aria-label={label}>
          {options[key].map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={d[key] === value}
              onClick={() => change({ [key]: value })}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
    );
  }
  function range(key: keyof typeof limits, label: string, step = 1) {
    const [lower, max] = limits[key];
    const min = key === "leading" ? Math.max(lower, d.size + 4) : lower;
    const auto = defaults[key] < 0;
    const explicit = d[key] >= 0;
    const value = explicit ? Math.max(d[key], min) : min;
    const display = explicit
      ? value + (key === "width" || key === "tint" ? "%" : "px")
      : "Auto";

    return (
      <div className="cd-row">
        <span>{label}</span>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          aria-valuetext={display}
          value={value}
          onChange={(e) => change({ [key]: e.target.valueAsNumber })}
        />
        <output>{display}</output>
        {auto ? (
          <button
            type="button"
            aria-label={`Use automatic ${label.toLowerCase()}`}
            aria-pressed={!explicit}
            onClick={() => change({ [key]: -1 })}
          >
            Auto
          </button>
        ) : null}
      </div>
    );
  }
  function toggle(
    key: {
      [K in keyof typeof d]: (typeof d)[K] extends boolean ? K : never;
    }[keyof typeof d],
    label: string,
  ) {
    return (
      <label className="cd-row">
        <span>{label}</span>
        <input
          type="checkbox"
          role="switch"
          checked={d[key]}
          onChange={() => change({ [key]: !d[key] })}
        />
      </label>
    );
  }
  return (
    <>
      <button
        type="button"
        ref={anchor}
        className="cd-trigger"
        aria-label="Customize composer"
        title="Customize composer"
        aria-expanded={!!preview}
        aria-haspopup="dialog"
        onClick={() => {
          setError(false);
          setPreview(preview ? null : d);
        }}
      >
        <SlidersHorizontal className="size-3.5" />
      </button>
      {preview && (
        <Popover
          anchor={anchor}
          side="top"
          align="end"
          width={348}
          maxHeight={480}
          minHeight={DESIGNER_MIN_HEIGHT}
          gap={gap}
          role="dialog"
          aria-label="Customize composer"
          autoFocus
          trapFocus
          onDismiss={close}
          data-composer-designer
          className="cd-panel"
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
        >
          <header>
            <strong>Customize composer</strong>
            <button
              type="button"
              aria-label="Close composer settings"
              onClick={close}
            >
              <X className="size-4" />
            </button>
          </header>
          <div
            className="cd-segments cd-tabs"
            role="group"
            aria-label="Composer settings"
          >
            {["Layout", "Style", "Text", "Tools"].map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={section === s}
                onClick={() => setSection(s)}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="cd-scroll" key={section}>
            {section === "Layout" && (
              <>
                {choice("toolbar", "Toolbar")}
                {choice("workspace", "Workspace")}
                {choice("attachments", "Attachments")}
                {range("thumbnail", "Image size", 4)}
                {range("width", "Width", 5)}
                {range("height", "Max height", 10)}
                {range("inset", "Padding")}
                {range("gap", "Tool spacing")}
              </>
            )}
            {section === "Style" && (
              <>
                {toggle("winter", "Frost and 3D mascot")}
                {choice("surface", "Surface")}
                {d.surface === "Tint" && range("tint", "Tint strength")}
                {choice("outline", "Border")}
                {choice("shadow", "Shadow")}
                {range("radius", "Corners")}
                {choice("action", "Send button")}
                {range("button", "Button size")}
                {range("icon", "Tool icons")}
                <div className="cd-row">
                  <span>Accent</span>
                  <button
                    type="button"
                    onClick={() => change({ accent: "" })}
                    aria-pressed={!d.accent}
                  >
                    Theme
                  </button>
                  <input
                    type="color"
                    aria-label="Custom accent"
                    value={d.accent || "#5278db"}
                    onChange={(e) => change({ accent: e.target.value })}
                  />
                </div>
              </>
            )}
            {section === "Text" && (
              <>
                {choice("align", "Alignment")}
                <label className="cd-row">
                  <span>Placeholder</span>
                  <input
                    type="text"
                    maxLength={120}
                    placeholder="App default"
                    value={d.placeholder}
                    onChange={(e) => change({ placeholder: e.target.value })}
                  />
                </label>
                {choice("face", "Typeface")}
                {choice("weight", "Weight")}
                {range("size", "Font size")}
                {range("leading", "Line height")}
                {toggle("markdown", "Markdown highlighting")}
                {toggle("count", "Character count")}
              </>
            )}
            {section === "Tools" && (
              <>
                {choice("model", "Model settings")}
                {toggle("formatting", "Formatting bar")}
                {choice("attach", "Attach files")}
                {toggle("context", "Context meter")}
                {toggle("accessLabel", "Access label")}
                {choice("enhance", "Enhance prompt")}
                {choice("mic", "Dictation")}
              </>
            )}
          </div>
          {error && <div role="alert">Could not save composer settings.</div>}
          <footer>
            <button type="button" onClick={() => setPreview(defaults)}>
              <RotateCcw className="size-3.5" />
              Reset
            </button>
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="cd-apply"
              onClick={() => {
                try {
                  apply();
                  field.current?.focus();
                } catch {
                  setError(true);
                }
              }}
            >
              Apply
            </button>
          </footer>
        </Popover>
      )}
    </>
  );
}
