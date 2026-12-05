/**
 * Put a dictation transcript into the draft at the caret, keeping it from
 * gluing onto the words on either side. A silent transcript leaves the draft
 * untouched. The return value is what the field should hold after the edit.
 */
export function insertDictationText(
  value: string,
  start: number,
  end: number,
  spoken: string,
): { value: string; caret: number } {
  const clean = spoken.trim();
  if (!clean) return { value, caret: start };
  const before = value.slice(0, start);
  const after = value.slice(end);
  const prefix = before === "" || /\s$/.test(before) ? "" : " ";
  const suffix =
    after === "" ? (before === "" ? "" : " ") : /^\s/.test(after) ? "" : " ";
  return {
    value: before + prefix + clean + suffix + after,
    caret: (before + prefix + clean).length,
  };
}
