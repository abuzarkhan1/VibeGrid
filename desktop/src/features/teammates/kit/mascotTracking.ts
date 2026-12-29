import { crewMotion } from "../model/crewPreferences";
const tracked = new Set<HTMLElement>();
const lastNorm = new WeakMap<HTMLElement, { x: number; y: number }>();

let clientX = 0;
let clientY = 0;
let frameHandle: number | null = null;
let listening = false;

function applyGaze(): void {
  frameHandle = null;
  if (typeof window === "undefined") return;
  for (const el of tracked) {
    if (el.getAttribute("data-track-active") === "false") {
      lastNorm.delete(el);
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const radius = Math.max(rect.width * 2.4, 190);
    const nx = Math.max(
      -1,
      Math.min(1, (clientX - (rect.left + rect.width / 2)) / radius),
    );
    const ny = Math.max(
      -1,
      Math.min(1, (clientY - (rect.top + rect.height * 0.4)) / radius),
    );
    const prev = lastNorm.get(el);
    if (prev && Math.abs(prev.x - nx) < 0.012 && Math.abs(prev.y - ny) < 0.012)
      continue;
    lastNorm.set(el, { x: nx, y: ny });
    el.style.setProperty("--tm-trk-x", `${(nx * 3.3).toFixed(2)}px`);
    el.style.setProperty("--tm-trk-y", `${(ny * 2.6).toFixed(2)}px`);
    el.style.setProperty("--tm-head-turn", `${(nx * 2.2).toFixed(2)}deg`);
  }
}

function scheduleApply(): void {
  if (frameHandle !== null || typeof window === "undefined") return;
  frameHandle = window.requestAnimationFrame(applyGaze);
}

function onPointerMove(event: PointerEvent): void {
  clientX = event.clientX;
  clientY = event.clientY;
  scheduleApply();
}

function clearElement(el: HTMLElement): void {
  lastNorm.delete(el);
  el.style.removeProperty("--tm-trk-x");
  el.style.removeProperty("--tm-trk-y");
  el.style.removeProperty("--tm-head-turn");
}

function startListening(): void {
  if (listening || typeof window === "undefined") return;
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  listening = true;
}

function stopListening(): void {
  if (!listening || typeof window === "undefined") return;
  window.removeEventListener("pointermove", onPointerMove);
  if (frameHandle !== null) {
    window.cancelAnimationFrame(frameHandle);
    frameHandle = null;
  }
  listening = false;
}

let observer: IntersectionObserver | undefined;
const inView = new Set<HTMLElement>();
function refresh() {
  const mode = crewMotion();
  let anyActive = false;
  for (const el of tracked) {
    const active =
      inView.has(el) &&
      !document.hidden &&
      mode !== "Still" &&
      (mode === "Full" || el.dataset.mood !== "idle");
    anyActive ||= active;
    if (el.dataset.trackActive === String(active)) continue;
    el.dataset.trackActive = String(active);
    if (!active) clearElement(el);
  }
  if (anyActive) startListening();
  else stopListening();
}
export function registerMascotTracking(el: HTMLElement): () => void {
  if (!tracked.size) {
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("vibegrid:crew-preferences", refresh);
    window.addEventListener("storage", refresh);
    if (typeof IntersectionObserver !== "undefined")
      observer = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const target = e.target as HTMLElement;
          if (e.isIntersecting && tracked.has(target)) inView.add(target);
          else inView.delete(target);
        }
        refresh();
      });
  }
  tracked.add(el);
  inView.add(el);
  observer?.observe(el);
  refresh();
  return () => {
    tracked.delete(el);
    inView.delete(el);
    observer?.unobserve(el);
    clearElement(el);
    delete el.dataset.trackActive;
    refresh();
    if (tracked.size === 0) {
      observer?.disconnect();
      observer = undefined;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("vibegrid:crew-preferences", refresh);
      window.removeEventListener("storage", refresh);
    }
  };
}
