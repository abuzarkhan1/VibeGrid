// Imperative overlay painter for active Design Canvas gestures.
//
// Marquee rectangles, drag ghosts and layer drop indicators are painted by
// mutating DOM styles directly so pointer moves never commit React state.

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function createLayerEl(className: string, styles: Partial<CSSStyleDeclaration>): HTMLDivElement {
  const element = document.createElement("div");
  element.className = className;
  element.style.position = "absolute";
  element.style.display = "none";
  element.style.pointerEvents = "none";
  element.style.boxSizing = "border-box";
  Object.assign(element.style, styles);
  return element;
}

export class CanvasGestureLayer {
  private readonly root: HTMLElement;
  private readonly marqueeEl: HTMLDivElement;
  private readonly ghostEl: HTMLDivElement;
  private readonly dropEl: HTMLDivElement;
  private readonly chipEl: HTMLDivElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.marqueeEl = createLayerEl("canvas-gesture-marquee", {
      border: "1px solid var(--color-accent, #6366f1)",
      background: "color-mix(in srgb, var(--color-accent, #6366f1) 12%, transparent)",
      borderRadius: "2px",
    });
    this.ghostEl = createLayerEl("canvas-gesture-ghost", {
      border: "1.5px solid var(--color-accent, #6366f1)",
      background: "color-mix(in srgb, var(--color-accent, #6366f1) 8%, transparent)",
      borderRadius: "2px",
    });
    this.dropEl = createLayerEl("canvas-gesture-drop", {
      background: "var(--color-accent, #6366f1)",
      borderRadius: "1px",
    });
    this.chipEl = createLayerEl("canvas-gesture-chip", {
      background: "#525252",
      color: "#ffffff",
      fontSize: "11px",
      lineHeight: "1.25",
      padding: "1px 5px",
      borderRadius: "3px",
      whiteSpace: "nowrap",
      transform: "translate(10px, -50%)",
      fontVariantNumeric: "tabular-nums",
    });
    this.root.append(this.marqueeEl, this.ghostEl, this.dropEl, this.chipEl);
  }

  private paint(element: HTMLDivElement, rect: ScreenRect | null): void {
    if (!rect) {
      element.style.display = "none";
      return;
    }
    element.style.display = "block";
    element.style.left = `${rect.x}px`;
    element.style.top = `${rect.y}px`;
    element.style.width = `${Math.max(0, rect.width)}px`;
    element.style.height = `${Math.max(0, rect.height)}px`;
  }

  setMarquee(rect: ScreenRect | null): void {
    this.paint(this.marqueeEl, rect);
  }

  setGhost(rect: ScreenRect | null): void {
    this.paint(this.ghostEl, rect);
  }

  setDropIndicator(rect: ScreenRect | null): void {
    this.paint(this.dropEl, rect);
  }

  /** Shows a small live label beside the pointer while a drag previews a value. */
  setChip(text: string | null, point?: { x: number; y: number }): void {
    if (!text || !point) {
      this.chipEl.style.display = "none";
      return;
    }
    this.chipEl.style.display = "block";
    this.chipEl.textContent = text;
    this.chipEl.style.left = `${point.x}px`;
    this.chipEl.style.top = `${point.y}px`;
  }

  clear(): void {
    this.paint(this.marqueeEl, null);
    this.paint(this.ghostEl, null);
    this.paint(this.dropEl, null);
    this.setChip(null);
  }

  dispose(): void {
    this.marqueeEl.remove();
    this.ghostEl.remove();
    this.dropEl.remove();
    this.chipEl.remove();
  }
}
