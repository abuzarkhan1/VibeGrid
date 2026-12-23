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
  private guides = [createLayerEl("canvas-guide-x",{width:"1px",top:"0",bottom:"0",background:"var(--canvas-accent)"}),createLayerEl("canvas-guide-y",{height:"1px",left:"0",right:"0",background:"var(--canvas-accent)"})];
  setGuides(guides:{axis:"x"|"y";value:number}[]){
    for(const el of this.guides)el.style.display="none";
    for(const {axis,value} of guides){
      const el=this.guides[axis==="x"?0:1];
      el.style.display="block";
      el.style[axis==="x"?"left":"top"]=value+"px";
    }
  }
  private readonly root: HTMLElement;
  private readonly marqueeEl: HTMLDivElement;
  private readonly ghostEl: HTMLDivElement;
  private readonly dropEl: HTMLDivElement;
  private readonly chipEl: HTMLDivElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.marqueeEl = createLayerEl("canvas-gesture-marquee", {
      border: "1px solid var(--canvas-accent)",
      background: "color-mix(in srgb, var(--canvas-accent) 10%, transparent)",
      borderRadius: "4px",
    });
    this.ghostEl = createLayerEl("canvas-gesture-ghost", {
      border: "1.5px solid var(--canvas-accent)",
      background: "color-mix(in srgb, var(--canvas-accent) 8%, transparent)",
      borderRadius: "4px",
    });
    this.dropEl = createLayerEl("canvas-gesture-drop", {
      background: "var(--canvas-accent)",
      borderRadius: "2px",
    });
    this.chipEl = createLayerEl("canvas-gesture-chip", {
      background: "var(--canvas-chrome-bg, var(--color-surface))",
      color: "var(--color-content)",
      border: "1px solid var(--canvas-chrome-border, var(--color-stroke))",
      boxShadow: "var(--canvas-chrome-shadow)",
      fontSize: "11px",
      fontWeight: "500",
      lineHeight: "1.35",
      padding: "2px 7px",
      borderRadius: "6px",
      whiteSpace: "nowrap",
      transform: "translate(12px, -50%)",
      fontVariantNumeric: "tabular-nums",
    });
    this.root.append(...this.guides,this.marqueeEl, this.ghostEl, this.dropEl, this.chipEl);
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
    this.setGuides([]);
    this.paint(this.marqueeEl, null);
    this.paint(this.ghostEl, null);
    this.paint(this.dropEl, null);
    this.setChip(null);
  }

  dispose(): void {
    this.guides.forEach(el=>el.remove());
    this.marqueeEl.remove();
    this.ghostEl.remove();
    this.dropEl.remove();
    this.chipEl.remove();
  }
}
