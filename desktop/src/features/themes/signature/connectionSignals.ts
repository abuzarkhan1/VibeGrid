import {
  ambientMotionActive,
  subscribeAmbientMotion,
} from "../../../shared/lib/ambientMotion";

const FRAME_MS = 50;
const TRAVEL_MS = 1900;
const REST_MS = 1100;
const GLOW_MS = 420;
const TILES = [
  [[0, 0.2]],
  [
    [1, 0.08],
    [2, 0.86],
  ],
] as const;

export function startConnectionSignals(root: HTMLElement) {
  const media = window.matchMedia?.(
    "(prefers-reduced-motion: reduce), (forced-colors: active)",
  );
  const sides = [...root.children].map((side) => ({
    pulses: [...side.querySelectorAll<SVGPathElement>(".vg-connection-pulse")],
    tiles: [...side.querySelectorAll<HTMLElement>(":scope > span")],
  }));
  const visible = new Set<Element>();
  let timer = 0;
  let turn = 0;
  let lit: HTMLElement[] = [];

  const clear = () => {
    window.clearTimeout(timer);
    timer = 0;
    for (const { pulses } of sides)
      for (const pulse of pulses) pulse.style.opacity = "0";
    for (const tile of lit) delete tile.dataset.lit;
    lit = [];
  };
  const travel = () => {
    const side = sides[turn % 2];
    const route = Math.floor(turn / 2) % 2;
    const pulse = side?.pulses[route];
    if (!pulse) return;
    const started = performance.now();
    const step = () => {
      const elapsed = performance.now() - started;
      const progress = Math.min(1, elapsed / TRAVEL_MS);
      pulse.style.strokeDashoffset = String(5 - 105 * progress);
      pulse.style.opacity = String(
        Math.min(1, progress * 8, (1 - progress) * 5),
      );
      for (const [index, at] of TILES[route]) {
        const tile = side.tiles[index];
        if (!tile) continue;
        const since = elapsed - at * TRAVEL_MS;
        const on = since >= 0 && since < GLOW_MS;
        if (on === tile.hasAttribute("data-lit")) continue;
        tile.toggleAttribute("data-lit", on);
        lit = on ? [...lit, tile] : lit.filter((entry) => entry !== tile);
      }
      if (progress < 1 || lit.length > 0) {
        timer = window.setTimeout(step, FRAME_MS);
        return;
      }
      clear();
      turn += 1;
      timer = window.setTimeout(
        travel,
        Math.max(0, TRAVEL_MS + REST_MS - elapsed),
      );
    };
    step();
  };
  const sync = () => {
    clear();
    if (visible.size && ambientMotionActive() && !media?.matches)
      timer = window.setTimeout(travel, REST_MS);
  };
  const observer = new IntersectionObserver((entries) => {
    const wasVisible = visible.size > 0;
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    const isVisible = visible.size > 0;
    if (wasVisible !== isVisible) sync();
  });
  for (const svg of root.querySelectorAll(":scope > div > svg"))
    observer.observe(svg);
  const unsubscribe = subscribeAmbientMotion(sync);
  media?.addEventListener?.("change", sync);
  return () => {
    observer.disconnect();
    unsubscribe();
    media?.removeEventListener?.("change", sync);
    clear();
  };
}
