import { beginLayoutTransition } from "../../../shared/lib/layoutTransition";
import { canAnimateLayout, panelTiming } from "../../../shared/lib/motion";
import {
  applyDockGridStyle,
  dockGridStyle,
  isVerticalDock,
  type DockSide,
} from "./projectTerminal";

type Dock = { side: DockSide; size: number };
type Scope = { key: string; dock: Dock | null };

const HELD = [
  "display",
  "gridArea",
  "overflow",
  "minWidth",
  "minHeight",
  "alignItems",
  "justifyContent",
] as const;

function hold(host: HTMLElement, { side, size }: Dock) {
  const panel = host.firstElementChild;
  host.style.display = "flex";
  host.style.gridArea = "dock";
  host.style.overflow = "hidden";
  host.style.minWidth = host.style.minHeight = "0";
  if (side === "top") host.style.alignItems = "flex-end";
  if (side === "left") host.style.justifyContent = "flex-end";
  if (panel instanceof HTMLElement) {
    panel.style.flex = "none";
    panel.style.width = isVerticalDock(side) ? "100%" : `${size}px`;
    panel.style.height = isVerticalDock(side) ? `${size}px` : "100%";
  }
  return (shown: boolean) => {
    for (const property of HELD) host.style[property] = "";
    if (shown) host.style.gridArea = "dock";
    if (panel instanceof HTMLElement) {
      panel.style.flex = panel.style.width = panel.style.height = "";
    }
  };
}

function track({ side, size }: Dock, value: number) {
  const style = dockGridStyle(side, size);
  const property = isVerticalDock(side)
    ? "gridTemplateRows"
    : "gridTemplateColumns";
  return {
    [property]: String(style[property]).replace(/\d+px/, `${value}px`),
  };
}

export function createDockMotion() {
  let previous: Scope | null = null;
  let host: HTMLElement | null = null;
  let finish: (() => void) | null = null;

  return {
    sync(grid: HTMLElement, next: Scope, enabled: boolean) {
      const before = previous;
      const running = finish !== null;
      if (
        running &&
        before?.key === next.key &&
        before.dock?.side === next.dock?.side &&
        before.dock?.size === next.dock?.size
      )
        return;
      const dock = next.dock ?? before?.dock;
      let from = before?.dock?.size ?? 0;
      if (running && dock) {
        const sizes = getComputedStyle(grid)[
          isVerticalDock(dock.side) ? "gridTemplateRows" : "gridTemplateColumns"
        ].split(" ");
        from =
          parseFloat(
            sizes[dock.side === "top" || dock.side === "left" ? 0 : sizes.length - 1],
          ) || 0;
      }
      finish?.();
      previous = next;
      host = grid.querySelector<HTMLElement>("[data-dock-shown]") ?? host;
      applyDockGridStyle(grid, next.dock?.side ?? null, next.dock?.size ?? 0);
      const opening = !!next.dock;
      if (
        !enabled ||
        !dock ||
        before?.key !== next.key ||
        opening === !!before.dock ||
        !canAnimateLayout(grid)
      )
        return;

      applyDockGridStyle(grid, dock.side, dock.size);
      const release = host?.isConnected ? hold(host, dock) : null;
      const to = opening ? dock.size : 0;
      const end = beginLayoutTransition();
      const animation = grid.animate(
        [track(dock, from), track(dock, to)],
        panelTiming(from, to, dock.size, opening),
      );
      animation.pause();
      const start = requestAnimationFrame(() => animation.play());
      finish = () => {
        finish = null;
        cancelAnimationFrame(start);
        animation.onfinish = null;
        animation.cancel();
        release?.(opening);
        if (!opening) applyDockGridStyle(grid, null, 0);
        end();
      };
      animation.onfinish = finish;
    },
    stop() {
      finish?.();
    },
  };
}
