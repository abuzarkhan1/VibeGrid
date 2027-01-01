import type { RefObject } from "react";
import "./composerDesign.css";

type Field = RefObject<HTMLTextAreaElement | null>;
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
