type DraftField = HTMLTextAreaElement | HTMLInputElement;

export type CapturedDraft = {
  field: DraftField;
  value: string;
  start: number;
  end: number;
};

export function captureDraft(
  target: EventTarget | null,
): CapturedDraft | null {
  const field =
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement
      ? target
      : null;
  if (!field) return null;
  return {
    field,
    value: field.value,
    start: field.selectionStart ?? 0,
    end: field.selectionEnd ?? 0,
  };
}

function valueWithPaste(captured: CapturedDraft, text: string): string {
  return (
    captured.value.slice(0, captured.start) +
    text +
    captured.value.slice(captured.end)
  );
}

// EXTERNAL(WebKit): WebKit can still insert a pasted file URI into an input or textarea even
// after preventDefault() is called on the paste event.
export function dropPastedText(captured: CapturedDraft, text: string) {
  if (!text) return;
  const { field } = captured;
  const inserted = valueWithPaste(captured, text);
  if (field.value.startsWith(inserted)) {
    const extra = field.value.slice(inserted.length);
    const restored = captured.value + extra;
    if (field.value === restored) return;
    field.value = restored;
    const caret = extra ? restored.length : captured.start;
    field.setSelectionRange(caret, caret);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  const end = field.selectionEnd ?? field.value.length;
  const start = end - text.length;
  if (start < 0 || field.value.slice(start, end) !== text) return;
  field.setRangeText("", start, end, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function insertRestoredText(captured: CapturedDraft, text: string) {
  const { field } = captured;
  if (text && field.value.startsWith(valueWithPaste(captured, text))) return;
  const unchanged = field.value === captured.value;
  const start = unchanged
    ? captured.start
    : (field.selectionStart ?? field.value.length);
  const end = unchanged ? captured.end : start;
  field.setRangeText(text, start, end, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
