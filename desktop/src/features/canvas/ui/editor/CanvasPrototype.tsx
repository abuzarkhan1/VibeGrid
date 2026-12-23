import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { canvasAssetUrl } from "../../model/canvasApi";
import type { DesignFrame } from "../../model/types";
import type { Wire } from "../../model/canvasStudio";
import { createCanvasRenderer } from "./canvasRenderer";
import { prefersReducedMotion } from "../../../../shared/lib/motion";

function Scene({
  frame,
  links,
  go,
  motion,
  duration = 210,
  easing = "ease-out",
}: {
  frame: DesignFrame;
  links: Wire[];
  go: (link: Wire) => void;
  motion: Wire["motion"];
  duration?: number;
  easing?: Wire["easing"];
}) {
  const host = useRef<HTMLDivElement>(null);
  const navigate = useRef(go);
  navigate.current = go;
  useLayoutEffect(() => {
    const el = host.current!;
    const renderer = createCanvasRenderer(el, {
      resolveAsset: canvasAssetUrl,
      interactive: true,
    });
    renderer.render(frame);
    const root = renderer.shadow;
    const controls = links.filter((l) => l.from === frame.id);
    const stop = new AbortController();
    let start: { x: number; y: number; target: EventTarget | null } | undefined;
    const fire = (event: Event, trigger: Wire["trigger"]) => {
      for (const node of event.composedPath()) {
        if (!(node instanceof Element)) continue;
        if (node.matches(':disabled,[aria-disabled="true"]')) return;
        const candidates = controls.filter(
          (l) =>
            l.layer === node.getAttribute("data-vc-layer") &&
            l.trigger === trigger,
        );
        const valid = !root.querySelector(":invalid");
        const link =
          candidates.find(
            (l) => l.condition === (valid ? "Valid" : "Invalid"),
          ) ?? candidates.find((l) => !l.condition || l.condition === "Always");
        if (link) {
          if (trigger === "Click" || trigger === "Enter")
            event.preventDefault();
          navigate.current(link);
          return;
        }
      }
    };
    for (const link of controls) {
      const node = renderer.elementForLayer(link.layer) as HTMLElement | null;
      if (!node) continue;
      if (link.trigger === "Click" || link.trigger === "Drag")
        node.style.cursor = link.trigger === "Drag" ? "grab" : "pointer";
      if (
        node.tabIndex < 0 &&
        link.trigger !== "After delay" &&
        !node.matches(":disabled")
      )
        node.tabIndex = 0;
    }
    const on = (type: string, handler: (e: Event) => void) =>
      root.addEventListener(type, handler, { signal: stop.signal });
    on("submit", (e) => e.preventDefault());
    on("click", (e) => {
      if ((e.target as Element)?.closest("a")) e.preventDefault();
      fire(e, "Click");
    });
    on("mouseover", (e) => fire(e, "Hover"));
    on("focusin", (e) => fire(e, "Focus"));
    on("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter") {
        fire(e, "Enter");
        if (
          !e.defaultPrevented &&
          !(e.target as Element).matches("input,textarea,button,select,a")
        )
          fire(e, "Click");
      }
    });
    on("pointerdown", (event) => {
      const e = event as PointerEvent;
      start = { x: e.clientX, y: e.clientY, target: e.target };
    });
    on("pointermove", (event) => {
      const e = event as PointerEvent;
      if (
        start &&
        e.buttons &&
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12
      ) {
        const node = start.target;
        start = undefined;
        const link = controls.find(
          (l) =>
            l.trigger === "Drag" &&
            node instanceof Node &&
            renderer.elementForLayer(l.layer)?.contains(node),
        );
        if (link) navigate.current(link);
      }
    });
    const delayed = controls.find((l) => l.trigger === "After delay");
    const timer = delayed
      ? setTimeout(
          () => navigate.current(delayed),
          Math.max(250, delayed.delay ?? 1200),
        )
      : undefined;
    if (motion !== "Instant" && !prefersReducedMotion())
      el.animate(
        [
          {
            opacity: 0,
            translate:
              motion === "Slide"
                ? "24px 0"
                : motion === "Drawer"
                  ? "100% 0"
                  : "0 0",
          },
          { opacity: 1, translate: "0 0" },
        ],
        { duration, easing },
      );
    return () => {
      clearTimeout(timer);
      stop.abort();
      renderer.dispose();
    };
  }, [frame, links, motion, duration, easing]);
  return (
    <div
      data-canvas-scene={frame.id}
      ref={host}
      style={{ width: frame.width, height: frame.height }}
    />
  );
}

export function CanvasPrototype({
  frames,
  start,
  links,
  close,
}: {
  frames: DesignFrame[];
  start: DesignFrame;
  links: Wire[];
  close: () => void;
}) {
  const [trail, set] = useState<Wire[]>([]);
  const [restart, reset] = useState(0);
  const [size, resize] = useState({ w: 1, h: 1 });
  const shell = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const current = trail[trail.length - 1];
  const screen = (id?: string) => frames.find((f) => f.id === id) ?? start;
  const frame = screen(current?.to);
  const overlay = current?.motion === "Overlay" || current?.motion === "Drawer";
  const base = overlay ? screen(current.from) : frame;
  const scale = Math.min(
    size.w / Math.max(base.width, frame.width),
    size.h / Math.max(base.height, frame.height),
    1,
  );
  const back = () => set((t) => t.slice(0, -1));
  const go = (wire: Wire) => {
    if (wire.to !== frame.id) set((t) => [...t.slice(-79), wire]);
  };
  useEffect(() => {
    const dialog = shell.current!;
    dialog.showModal();
    const observer = new ResizeObserver(([entry]) =>
      resize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(stage.current!);
    return () => {
      observer.disconnect();
      dialog.close();
    };
  }, []);
  return createPortal(
    <dialog
      aria-label="Play prototype"
      ref={shell}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className="m-0 h-screen max-h-none w-screen max-w-none bg-background-base p-0 text-content"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-4 border-b border-stroke px-5 py-3 text-ui">
          <button
            disabled={!trail.length}
            className="disabled:opacity-30"
            onClick={back}
          >
            Back
          </button>
          <button
            onClick={() => {
              set([]);
              reset((r) => r + 1);
            }}
          >
            Restart
          </button>
          <strong
            className="min-w-0 flex-1 truncate text-center"
            aria-live="polite"
          >
            {frame.title}
          </strong>
          <button
            onClick={() =>
              document.fullscreenElement
                ? void document.exitFullscreen()
                : void stage.current?.requestFullscreen?.().catch(() => {})
            }
          >
            Fullscreen
          </button>
          <button onClick={close}>Exit</button>
        </header>
        <div
          ref={stage}
          className="relative grid min-h-0 flex-1 place-items-center overflow-hidden bg-content/5"
        >
          <div
            key={restart}
            style={{ width: base.width * scale, height: base.height * scale }}
          >
            <div
              style={{
                width: base.width,
                height: base.height,
                transform: "scale(" + scale + ")",
                transformOrigin: "top left",
              }}
              className="relative bg-white shadow-xl"
            >
              <div inert={overlay}>
                <Scene
                  key={base.id}
                  frame={base}
                  links={links}
                  go={go}
                  duration={overlay ? undefined : current?.duration}
                  easing={overlay ? undefined : current?.easing}
                  motion={
                    overlay
                      ? (trail[trail.length - 2]?.motion ?? "Instant")
                      : (current?.motion ?? "Instant")
                  }
                />
              </div>
              {overlay && (
                <div
                  className="absolute inset-0 flex items-center bg-black/30"
                  style={{
                    justifyContent:
                      current.motion === "Drawer" ? "flex-end" : "center",
                  }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) back();
                  }}
                >
                  <div className="bg-white">
                    <Scene
                      key={frame.id}
                      frame={frame}
                      links={links}
                      go={go}
                      duration={current.duration}
                      easing={current.easing}
                      motion={current.motion}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
