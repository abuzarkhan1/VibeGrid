import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import "../styles/teammates.css";
import { useReducedMotion } from "../kit/useReducedMotion";

export type SlidingTabOption<T extends string> = {
  readonly value: T;
  readonly label: ReactNode;
};

export function SlidingTabs<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
}: {
  readonly value: T;
  readonly options: readonly SlidingTabOption<T>[];
  readonly onChange: (next: T) => void;
  readonly ariaLabel: string;
  readonly className?: string;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const reduced = useReducedMotion();

  const measure = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!active) return;
    setIndicator({
      left: active.offsetLeft,
      width: active.offsetWidth,
      ready: true,
    });
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [value, options.length, measure]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [measure]);

  return (
    <div
      ref={listRef}
      className={`tm-sliding-tabs ${className}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
    >
      {indicator.ready && indicator.width > 0 ? (
        <span
          className="tm-sliding-tabs__pill"
          aria-hidden="true"
          style={{
            transform: `translateX(${indicator.left}px)`,
            width: `${indicator.width}px`,
            transition: reduced
              ? "none"
              : "transform 200ms cubic-bezier(.22,1,.36,1), width 200ms cubic-bezier(.22,1,.36,1)",
          }}
        />
      ) : null}
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            className="tm-sliding-tabs__tab"
            aria-selected={selected}
            aria-pressed={selected}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function ScrollEdges({
  children,
  className = "",
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [fades, setFades] = useState<{ top: boolean; bottom: boolean }>({
    top: false,
    bottom: false,
  });

  const sync = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const top = el.scrollTop > 4;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 4;
    setFades((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  useEffect(() => {
    sync();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    const updates=new MutationObserver(sync);
    updates.observe(el,{childList:true,subtree:true,characterData:true});
    return () => {observer.disconnect();updates.disconnect();};
  }, [sync]);

  return (
    <div
      ref={ref}
      onScroll={sync}
      className={`tm-scroll-edges ${className}`.trim()}
      data-fade-top={fades.top ? "true" : undefined}
      data-fade-bottom={fades.bottom ? "true" : undefined}
    >
      {children}
    </div>
  );
}

export function ActivityShine({
  children,
  className = "",
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return <span className={`tm-activity-shine ${className}`.trim()}>{children}</span>;
}

export function DigitRoll({
  value,
  className = "",
}: {
  readonly value: string;
  readonly className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <span className={`tm-digit-roll tabular-nums ${className}`.trim()} aria-label={value}>
      {value.split("").map((ch, idx) => (
        <span
          key={`${idx}-${ch}`}
          className={reduced ? "" : "tm-digit-roll__char"}
          aria-hidden="true"
        >
          {ch}
        </span>
      ))}
    </span>
  );
}
