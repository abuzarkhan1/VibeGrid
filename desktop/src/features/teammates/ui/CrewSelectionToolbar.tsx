import { useCallback, useEffect, useState, type RefObject } from "react";
import "../styles/teammates.css";
import {
  Copy,
  CornerDownRight,
  MessageSquarePlus,
  Sparkles,
  StickyNote,
  WandSparkles,
} from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";

export type SelectionQuickAction =
  | "quote"
  | "ask"
  | "explain"
  | "read-aloud"
  | "remember"
  | "remember-shared"
  | "copy";

type CapturedSelection = {
  readonly messageId: string;
  readonly text: string;
  readonly rect: { x: number; y: number };
};

const INTERACTIVE_SELECTOR =
  'input, textarea, select, button, [contenteditable="true"], [role="toolbar"], [role="dialog"]';

function setPersistentHighlight(range: Range | null): void {
  try {
    const cssAny = CSS as unknown as {
      highlights?: { set: (name: string, hl: unknown) => void; delete: (name: string) => void };
    };
    const HighlightCtor = (globalThis as unknown as { Highlight?: new (r: Range) => unknown }).Highlight;
    if (!cssAny?.highlights || !HighlightCtor) return;
    if (!range) {
      cssAny.highlights.delete("crew-selection");
      return;
    }
    cssAny.highlights.set("crew-selection", new HighlightCtor(range.cloneRange()));
  } catch {
  }
}

function findMessageContainer(node: Node | null, scope: HTMLElement): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== scope) {
    if (cur instanceof HTMLElement) {
      if (cur.dataset.selectionMessageId || cur.dataset.messageId || cur.dataset.blockId) {
        return cur;
      }
    }
    cur = cur.parentNode;
  }
  return null;
}

export function CrewSelectionToolbar({
  scopeRef,
  onAction,
  showTeamBrain = true,
}: {
  readonly scopeRef: RefObject<HTMLElement | null>;
  readonly onAction: (action: SelectionQuickAction, text: string, messageId: string) => void;
  readonly showTeamBrain?: boolean;
}) {
  const [captured, setCaptured] = useState<CapturedSelection | null>(null);

  const dismiss = useCallback(() => {
    setCaptured(null);
    setPersistentHighlight(null);
  }, []);

  useEffect(() => {
    const capture = () => {
      const scope = scopeRef.current;
      if (!scope) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount !== 1 || sel.isCollapsed) {
        dismiss();
        return;
      }
      const range = sel.getRangeAt(0);
      if (range.collapsed) {
        dismiss();
        return;
      }
      const startEl =
        range.startContainer instanceof HTMLElement
          ? range.startContainer
          : range.startContainer.parentElement;
      if (!startEl || !scope.contains(startEl) || startEl.closest(INTERACTIVE_SELECTOR)) {
        dismiss();
        return;
      }
      const startMsg = findMessageContainer(range.startContainer, scope);
      const endMsg = findMessageContainer(range.endContainer, scope);
      if (!startMsg || startMsg !== endMsg) {
        dismiss();
        return;
      }
      const messageId =
        startMsg.dataset.selectionMessageId ||
        startMsg.dataset.messageId ||
        startMsg.dataset.blockId ||
        "";
      const text = sel.toString().replace(/\u00a0/g, " ").trim();
      if (!messageId || text.length < 2) {
        dismiss();
        return;
      }
      const rect = range.getBoundingClientRect();
      const x = rect.width > 0 ? rect.left + rect.width / 2 : 120;
      const y = rect.top > 0 ? Math.max(48, rect.top - 8) : 120;
      setPersistentHighlight(range);
      setCaptured({ messageId, text, rect: { x, y } });
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dismiss();
        return;
      }
      if (e.shiftKey) capture();
    };
    document.addEventListener("mouseup", capture);
    document.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("mouseup", capture);
      document.removeEventListener("keyup", onKeyUp);
      setPersistentHighlight(null);
    };
  }, [scopeRef, dismiss]);

  if (!captured) return null;

  const trigger = (action: SelectionQuickAction) => {
    const { text, messageId } = captured;
    window.getSelection()?.removeAllRanges();
    dismiss();
    onAction(action, text, messageId);
  };

  return (
    <Popover
      anchor={captured.rect}
      side="top"
      align="center"
      autoFocus={false}
      onDismiss={dismiss}
      role="toolbar"
      aria-label="Selected text quick actions"
    >
      <div className="tm tm-selection-bar">
        <button
          type="button"
          className="tm-selection-bar__btn"
          title="Quote selection in composer"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => trigger("quote")}
        >
          <CornerDownRight className="size-3.5" />
          <span>Quote</span>
        </button>
        <button
          type="button"
          className="tm-selection-bar__btn"
          title="Ask follow-up about selection"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => trigger("ask")}
        >
          <MessageSquarePlus className="size-3.5" />
          <span>Ask</span>
        </button>
        <button
          type="button"
          className="tm-selection-bar__btn"
          title="Ask teammate to explain this"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => trigger("explain")}
        >
          <WandSparkles className="size-3.5" />
          <span>Explain</span>
        </button>
        <span className="tm-selection-bar__sep" aria-hidden="true" />
        <button
          type="button"
          className="tm-selection-bar__btn"
          title="Save selection to MEMORY.md"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => trigger("remember")}
        >
          <StickyNote className="size-3.5" />
          <span>Remember</span>
        </button>
        {showTeamBrain ? (
          <button
            type="button"
            className="tm-selection-bar__btn"
            title="Save selection to shared Team Brain"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => trigger("remember-shared")}
          >
            <Sparkles className="size-3.5" />
            <span>Team</span>
          </button>
        ) : null}
        <button
          type="button"
          className="tm-selection-bar__btn"
          title="Read selection aloud"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => trigger("read-aloud")}
        >
          <span>Speak</span>
        </button>
        <button
          type="button"
          className="tm-selection-bar__btn"
          title="Copy selected text"
          aria-label="Copy selected text"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => trigger("copy")}
        >
          <Copy className="size-3.5" />
        </button>
      </div>
    </Popover>
  );
}
