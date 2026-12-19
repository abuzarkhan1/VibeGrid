import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

const SLIDE_MS = 280;
const EASE = "cubic-bezier(0.2, 0.9, 0.3, 1)";
const TRANSITION = `transform ${SLIDE_MS}ms ${EASE}, opacity ${SLIDE_MS}ms ${EASE}`;

export type StackPage = { key: string; node: ReactNode };

type Layer = StackPage & { leaving: boolean };

export function PanelStack({
  pages,
  children,
}: {
  pages: StackPage[];
  children: ReactNode;
}) {
  const [layers, setLayers] = useState<Layer[]>([]);
  const timers = useRef(new Map<string, number>());

  const keys = pages.map((page) => page.key).join("\u0000");
  useLayoutEffect(() => {
    setLayers((current) => {
      const wanted = new Set(pages.map((page) => page.key));
      const next: Layer[] = pages.map((page) => ({ ...page, leaving: false }));
      for (const layer of current)
        if (!wanted.has(layer.key)) next.push({ ...layer, leaving: true });
      return next;
    });
    for (const [key, timer] of timers.current)
      if (pages.some((page) => page.key === key)) {
        window.clearTimeout(timer);
        timers.current.delete(key);
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);

  useLayoutEffect(() => {
    for (const layer of layers) {
      if (!layer.leaving || timers.current.has(layer.key)) continue;
      timers.current.set(
        layer.key,
        window.setTimeout(() => {
          timers.current.delete(layer.key);
          setLayers((current) =>
            current.filter(
              (entry) => !(entry.key === layer.key && entry.leaving),
            ),
          );
        }, SLIDE_MS),
      );
    }
  }, [layers]);

  useLayoutEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
    };
  }, []);

  const content = new Map(pages.map((page) => [page.key, page.node]));
  const open = layers.filter((layer) => !layer.leaving);
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      onScroll={(event) => {
        event.currentTarget.scrollLeft = 0;
        event.currentTarget.scrollTop = 0;
      }}
    >
      <Covered covered={open.length > 0}>{children}</Covered>
      {layers.map((layer) => {
        const index = open.findIndex((entry) => entry.key === layer.key);
        return (
          <PageLayer
            key={layer.key}
            leaving={layer.leaving}
            covered={index >= 0 && index < open.length - 1}
          >
            {content.get(layer.key) ?? layer.node}
          </PageLayer>
        );
      })}
    </div>
  );
}

function Covered({
  covered,
  children,
}: {
  covered: boolean;
  children: ReactNode;
}) {
  return (
    <div
      inert={covered || undefined}
      aria-hidden={covered || undefined}
      style={{
        transition: TRANSITION,
        transform: covered ? "translateX(-18%)" : "none",
        opacity: covered ? 0 : 1,
      }}
      className="flex min-h-0 flex-1 flex-col motion-reduce:!transition-none"
    >
      {children}
    </div>
  );
}

function PageLayer({
  leaving,
  covered,
  children,
}: {
  leaving: boolean;
  covered: boolean;
  children: ReactNode;
}) {
  const [entered, setEntered] = useState(false);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const shown = entered && !leaving;
  return (
    <div
      inert={covered || leaving || undefined}
      aria-hidden={covered || undefined}
      style={{
        transition: TRANSITION,
        transform: !shown
          ? "translateX(100%)"
          : covered
            ? "translateX(-18%)"
            : "none",
        opacity: covered ? 0 : 1,
      }}
      className="absolute inset-0 flex min-h-0 flex-col motion-reduce:!transition-none"
    >
      {children}
    </div>
  );
}
