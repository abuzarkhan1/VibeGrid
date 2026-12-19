const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

// EXTERNAL(CodeMirror / xterm.js): Right-clicks in CodeMirror and xterm.js land on rendered
// line elements rather than the underlying contenteditable or hidden textarea, requiring
// container selectors for native context menu detection.
const NATIVE_MENU_TARGETS = [
  "textarea",
  '[contenteditable]:not([contenteditable="false"])',
  ".cm-editor",
  ".vibegrid-terminal",
  ".xterm",
  "a[href]",
  "img",
  "video",
].join(", ");

export type ContextMenuEventLike = Pick<
  MouseEvent,
  "target" | "defaultPrevented" | "clientX" | "clientY" | "shiftKey"
>;

export type ContextMenuSelection = Pick<
  Selection,
  "isCollapsed" | "rangeCount" | "getRangeAt"
>;

function targetElement(target: EventTarget | null): Element | null {
  const node = target as Node | null;
  if (!node || typeof node.nodeType !== "number") return null;
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

function hasNativeMenu(element: Element): boolean {
  if (element.closest(NATIVE_MENU_TARGETS)) return true;
  const input = element.closest("input");
  return Boolean(input && !NON_TEXT_INPUT_TYPES.has(input.type));
}

// EXTERNAL(WebKit): WebKit on macOS offers Copy and Look Up only when the click lands inside
// the active selection (otherwise selecting the word under the pointer), requiring a
// selection-rect hit test.
function isOnSelection(
  selection: ContextMenuSelection | null,
  x: number,
  y: number,
): boolean {
  if (!selection || selection.isCollapsed) return false;
  for (let i = 0; i < selection.rangeCount; i++) {
    const rects = selection.getRangeAt(i).getClientRects();
    for (let j = 0; j < rects.length; j++) {
      const rect = rects[j];
      if (
        x >= rect.left &&
        x <= rect.right &&
        y >= rect.top &&
        y <= rect.bottom
      ) {
        return true;
      }
    }
  }
  return false;
}

export function shouldHideNativeContextMenu(
  event: ContextMenuEventLike,
  selection: ContextMenuSelection | null,
  { allowInspect = false }: { allowInspect?: boolean } = {},
): boolean {
  if (event.defaultPrevented) return false;
  if (allowInspect && event.shiftKey) return false;
  const element = targetElement(event.target);
  if (element && hasNativeMenu(element)) return false;
  return !isOnSelection(selection, event.clientX, event.clientY);
}

export function installNativeContextMenuGuard(
  target: Window = window,
  allowInspect: boolean = import.meta.env.DEV,
): () => void {
  const onContextMenu = (event: MouseEvent) => {
    if (
      shouldHideNativeContextMenu(event, target.getSelection(), {
        allowInspect,
      })
    ) {
      event.preventDefault();
    }
  };
  target.addEventListener("contextmenu", onContextMenu);
  return () => target.removeEventListener("contextmenu", onContextMenu);
}
