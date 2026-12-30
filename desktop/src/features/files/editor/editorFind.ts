import { keybindingPressed } from "../../settings/model/settings";
import {
  handleFilePreviewFindKey,
  openFindInActiveFilePreview,
} from "../ui/FilePreviewSearch";

export type EditorFindTarget = {
  openFind: () => void;
  openReplace: () => void;
  findNext: () => void;
  findPrevious: () => void;
  close: () => boolean;
};

let resolveTarget: (element: HTMLElement) => EditorFindTarget | null = () => null;

export function registerEditorFind(resolve: typeof resolveTarget): void {
  resolveTarget = resolve;
}

export function handleEditorFindKey(event: KeyboardEvent): boolean {
  if (event.isComposing) return false;

  const target = event.target instanceof Element ? event.target : null;
  if (
    target?.closest(
      "[data-file-picker], [data-model-picker], [data-branch-picker], [data-skill-picker], [data-mention-picker]",
    )
  ) {
    return false;
  }

  if (handleFilePreviewFindKey(event)) return true;

  const editor = editorForFind();
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();

  const defaultReplace = mod && event.altKey && !event.shiftKey && key === "f";
  const defaultFind = mod && !event.altKey && !event.shiftKey && key === "f";
  if (
    (defaultReplace && !keybindingPressed("Editor: Replace", event, true)) ||
    (defaultFind && !keybindingPressed("Editor: Find", event, true))
  ) {
    event.preventDefault();
    return true;
  }

  if (keybindingPressed("Editor: Replace", event, defaultReplace)) {
    if (!editor) return false;
    event.preventDefault();
    editor.openReplace();
    return true;
  }

  if (keybindingPressed("Editor: Find", event, defaultFind)) {
    if (!editor) return false;
    event.preventDefault();
    editor.openFind();
    return true;
  }

  if (event.key === "F3" || (mod && !event.altKey && key === "g")) {
    if (!editor) return false;
    event.preventDefault();
    if (event.shiftKey) editor.findPrevious();
    else editor.findNext();
    return true;
  }

  if (event.key === "Escape") {
    if (!editor?.close()) return false;
    event.preventDefault();
    return true;
  }

  return false;
}

function isUsableEditorElement(node: Element): boolean {
  if (!(node instanceof HTMLElement)) return false;
  return !isHiddenEditorHost(node);
}

export function isHiddenEditorHost(node: {
  closest: (selector: string) => unknown;
  checkVisibility?: () => boolean;
}): boolean {
  if (node.closest(".hidden, .invisible, [hidden], [aria-hidden='true']")) {
    return true;
  }
  if (typeof node.checkVisibility === "function" && !node.checkVisibility()) {
    return true;
  }
  return false;
}

function editorElementForFind(): HTMLElement | null {
  const focused = focusedEditorElement();
  if (focused && isUsableEditorElement(focused)) return focused;
  for (const node of document.querySelectorAll(".cm-editor")) {
    if (node instanceof HTMLElement && isUsableEditorElement(node)) return node;
  }
  return null;
}

function focusedEditorElement(): HTMLElement | null {
  const active = document.activeElement;
  if (active instanceof Element) {
    const fromActive = active.closest(".cm-editor");
    if (fromActive instanceof HTMLElement) return fromActive;
  }
  const focused = document.querySelector(".cm-editor.cm-focused");
  return focused instanceof HTMLElement ? focused : null;
}

function editorForFind(): EditorFindTarget | null {
  const element = editorElementForFind();
  return element ? resolveTarget(element) : null;
}

export function openFindInActiveEditor(): boolean {
  if (openFindInActiveFilePreview()) return true;
  const editor = editorForFind();
  if (!editor) return false;
  editor.openFind();
  return true;
}
