// Session state for one inline text edit. Text changes preserve the
// formatting of surrounding rich text runs; range formatting (bold, italic,
// underline, strike, color, size, family) updates runs directly and a
// collapsed caret arms a pending format for the next typed characters.

import {
  applyRichTextStyle,
  applyRichTextTextChange,
  plainTextFromRuns,
  richTextFormatAt,
  richTextRunsEqual,
  toggleRichTextFormat,
  type RichTextFormat,
  type RichTextFormatKey,
  type RichTextRun,
  type RichTextStylePatch,
} from "../../model/canvasRichText";
import { normalizeTextEdit, type CanvasTextEditState } from "./canvasTextEdit";

export interface CanvasTextSessionCallbacks {
  onCommit(
    frameId: string,
    blockId: string,
    runs: RichTextRun[],
    base: RichTextFormat,
  ): void;
  onCancel(): void;
}

function cloneRuns(runs: readonly RichTextRun[]): RichTextRun[] {
  return runs.map((run) => ({ ...run, text: normalizeTextEdit(run.text) }));
}

export class CanvasTextSession {
  private state: CanvasTextEditState | null = null;
  private originalRuns: RichTextRun[] = [];
  private callbacks: CanvasTextSessionCallbacks;

  constructor(callbacks: CanvasTextSessionCallbacks) {
    this.callbacks = callbacks;
  }

  get active(): boolean {
    return this.state !== null;
  }

  get current(): CanvasTextEditState | null {
    return this.state;
  }

  get initialText(): string {
    return plainTextFromRuns(this.originalRuns);
  }

  start(state: CanvasTextEditState): void {
    const runs = cloneRuns(state.runs);
    this.originalRuns = cloneRuns(runs);
    this.state = {
      ...state,
      runs,
      text: plainTextFromRuns(runs),
      pendingFormat: null,
    };
  }

  update(text: string, selectionStart?: number, selectionEnd?: number): void {
    const state = this.state;
    if (!state) return;
    const previous = plainTextFromRuns(state.runs);
    const nextText = normalizeTextEdit(text);
    let runs = state.runs;
    if (previous !== nextText) {
      let prefix = 0;
      const maxPrefix = Math.min(previous.length, nextText.length);
      while (prefix < maxPrefix && previous[prefix] === nextText[prefix]) prefix += 1;
      let suffix = 0;
      const maxSuffix = Math.min(
        previous.length - prefix,
        nextText.length - prefix,
      );
      while (
        suffix < maxSuffix &&
        previous[previous.length - 1 - suffix] ===
          nextText[nextText.length - 1 - suffix]
      ) {
        suffix += 1;
      }
      const inserted = nextText.slice(prefix, nextText.length - suffix);
      runs = applyRichTextTextChange(state.runs, nextText);
      if (inserted.length > 0 && state.pendingFormat) {
        runs = applyRichTextStyle(
          runs,
          prefix,
          prefix + inserted.length,
          state.pendingFormat,
        );
      }
    }
    const start = selectionStart ?? state.selectionStart;
    const end = selectionEnd ?? state.selectionEnd;
    this.state = {
      ...state,
      text: nextText,
      runs,
      selectionStart: start,
      selectionEnd: end,
    };
  }

  setSelection(start: number, end: number): void {
    const state = this.state;
    if (!state) return;
    if (start === state.selectionStart && end === state.selectionEnd) return;
    const collapsed = start === end;
    const keepPending =
      collapsed &&
      state.selectionStart === state.selectionEnd &&
      start === state.selectionStart &&
      state.pendingFormat !== null;
    this.state = {
      ...state,
      selectionStart: start,
      selectionEnd: end,
      pendingFormat: keepPending ? state.pendingFormat : null,
    };
  }

  toggleFormat(format: RichTextFormatKey): void {
    const state = this.state;
    if (!state) return;
    const start = Math.min(state.selectionStart, state.selectionEnd);
    const end = Math.max(state.selectionStart, state.selectionEnd);
    if (end > start) {
      const runs = toggleRichTextFormat(state.runs, start, end, format);
      this.state = {
        ...state,
        runs,
        text: plainTextFromRuns(runs),
        pendingFormat: null,
      };
      return;
    }
    const at = richTextFormatAt(state.runs, start) ?? state.base;
    const current = state.pendingFormat?.[format] ?? at[format];
    const pending: RichTextStylePatch = {
      ...(state.pendingFormat ?? {}),
      [format]: !current,
    };
    this.state = { ...state, pendingFormat: pending };
  }

  applyStyle(styles: RichTextStylePatch): void {
    const state = this.state;
    if (!state) return;
    const start = Math.min(state.selectionStart, state.selectionEnd);
    const end = Math.max(state.selectionStart, state.selectionEnd);
    if (end > start) {
      const runs = applyRichTextStyle(state.runs, start, end, styles);
      this.state = {
        ...state,
        runs,
        text: plainTextFromRuns(runs),
        pendingFormat: null,
      };
      return;
    }
    const pending: RichTextStylePatch = { ...(state.pendingFormat ?? {}) };
    if (styles.bold !== undefined) pending.bold = styles.bold;
    if (styles.italic !== undefined) pending.italic = styles.italic;
    if (styles.underline !== undefined) pending.underline = styles.underline;
    if (styles.strike !== undefined) pending.strike = styles.strike;
    if ("color" in styles) pending.color = styles.color ?? "";
    if ("fontSize" in styles) pending.fontSize = styles.fontSize ?? "";
    if ("fontFamily" in styles) pending.fontFamily = styles.fontFamily ?? "";
    this.state = { ...state, pendingFormat: pending };
  }

  /** Commits the edit if the text or its formatting changed; ends the session. */
  commit(): void {
    const state = this.state;
    if (!state) return;
    this.state = null;
    const textChanged =
      plainTextFromRuns(state.runs) !== plainTextFromRuns(this.originalRuns);
    if (textChanged || !richTextRunsEqual(state.runs, this.originalRuns)) {
      this.callbacks.onCommit(
        state.frameId,
        state.blockId,
        state.runs,
        state.base,
      );
    }
  }

  cancel(): void {
    if (!this.state) return;
    this.state = null;
    this.callbacks.onCancel();
  }

  reset(): void {
    this.state = null;
    this.originalRuns = [];
  }
}
