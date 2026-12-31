// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { startConnectionSignals } from "./connectionSignals";

vi.mock("../../../shared/lib/ambientMotion", () => ({
  ambientMotionActive: () => true,
  subscribeAmbientMotion: () => () => {},
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps the final tile lit after the pulse ends and stops when branches hide", () => {
  vi.useFakeTimers();
  const root = document.createElement("div");
  root.innerHTML = (
    '<div><svg><path class="vg-connection-pulse"/><path class="vg-connection-pulse"/></svg>' +
    "<span></span><span></span><span></span></div>"
  ).repeat(2);
  const branches: Element[] = [];
  let show: (visible: boolean) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
      ) {
        show = (isIntersecting) =>
          callback(branches.map((target) => ({ target, isIntersecting })));
      }
      observe(target: Element) {
        branches.push(target);
      }
      disconnect() {
        branches.length = 0;
      }
    },
  );
  const stop = startConnectionSignals(root);
  try {
    expect(branches).toEqual([...root.querySelectorAll("svg")]);
    expect(vi.getTimerCount()).toBe(0);
    show!(true);
    vi.advanceTimersByTime(9050);
    const last = root.querySelector("span:last-child")!;
    expect(last.hasAttribute("data-lit")).toBe(true);
    vi.advanceTimersByTime(150);
    expect(last.hasAttribute("data-lit")).toBe(false);
    show!(false);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    stop();
  }
});
