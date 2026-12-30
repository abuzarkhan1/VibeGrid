import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { formatInteger } from "../../shared/lib/numbers";
import type { PopoverSide } from "../../shared/lib/popover";
import { Popover } from "../../shared/ui/Popover";

type Tip = {
  el: HTMLElement;
  label: string;
  detail: string | null;
  additions: number;
  deletions: number;
};

const TIP = "[data-rail-tip]";

function tipFor(target: EventTarget | null): Tip | null {
  const el =
    target instanceof Element ? target.closest<HTMLElement>(TIP) : null;
  const label = el?.dataset.railTip;
  if (!el || !label) return null;
  return {
    el,
    label,
    detail: el.dataset.railTipDetail ?? null,
    additions: Number(el.dataset.railTipAdditions ?? 0),
    deletions: Number(el.dataset.railTipDeletions ?? 0),
  };
}

export function useRailTooltip(side: PopoverSide = "right"): {
  handlers: {
    onPointerOver: (event: PointerEvent) => void;
    onPointerLeave: () => void;
    onPointerDown: (event: PointerEvent) => void;
    onFocus: (event: FocusEvent) => void;
    onBlur: () => void;
  };
  tooltip: ReactNode;
} {
  const [tip, setTip] = useState<Tip | null>(null);
  const clicked = useRef<HTMLElement | null>(null);

  const pending = useRef<number | undefined>(undefined);
  const cancel = () => window.clearTimeout(pending.current);
  useEffect(() => cancel, []);

  const show = (next: Tip | null) => {
    if (next?.el !== clicked.current) clicked.current = null;
    if (
      next &&
      (next.el === clicked.current || next.el.ariaExpanded === "true")
    ) {
      next = null;
    }
    setTip((prev) =>
      prev?.el === next?.el &&
      prev?.label === next?.label &&
      prev?.detail === next?.detail &&
      prev?.additions === next?.additions &&
      prev?.deletions === next?.deletions
        ? prev
        : next,
    );
  };

  const handlers = {
    onPointerOver: (event: PointerEvent) => {
      const next = tipFor(event.target);
      cancel();
      if (!next || tip) return show(next);
      pending.current = window.setTimeout(() => {
        if (next.el.isConnected && next.el.matches(":hover")) show(next);
      }, 450);
    },
    onPointerLeave: () => {
      cancel();
      clicked.current = null;
      setTip(null);
    },
    onPointerDown: (event: PointerEvent) => {
      cancel();
      clicked.current = tipFor(event.target)?.el ?? null;
      setTip(null);
    },
    onFocus: (event: FocusEvent) => {
      if (
        event.target instanceof Element &&
        event.target.matches(":focus-visible")
      ) {
        cancel();
        show(tipFor(event.target));
      }
    },
    onBlur: () => setTip(null),
  };

  const tooltip = tip ? (
    <Popover
      anchor={tip.el}
      side={side}
      align="center"
      gap={8}
      constrainHeight={false}
      rounded="rounded-lg"
      role="tooltip"
      data-rail-tooltip
      className="pointer-events-none whitespace-nowrap px-2.5 py-1.5 text-[12px] leading-tight"
    >
      <span className="font-medium text-content">{tip.label}</span>
      {tip.detail ? (
        <span className="ml-1.5 text-content-muted">{tip.detail}</span>
      ) : null}
      {tip.additions > 0 ? (
        <span className="ml-1.5 font-semibold tabular-nums text-diff-add-fg">
          +{formatInteger(tip.additions)}
        </span>
      ) : null}
      {tip.deletions > 0 ? (
        <span className="ml-1.5 font-semibold tabular-nums text-diff-del-fg">
          -{formatInteger(tip.deletions)}
        </span>
      ) : null}
    </Popover>
  ) : null;

  return { handlers, tooltip };
}
