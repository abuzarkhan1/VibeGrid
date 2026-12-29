import { useEffect, useRef, useState, type ReactNode } from "react";
import "../styles/teammates.css";

const CLOSE_MS = 220;

export function ComposerStackCard({
  open,
  children,
}: {
  readonly open: boolean;
  readonly children: ReactNode;
}) {
  const [rendered, setRendered] = useState(open);
  const lastChildrenRef = useRef<ReactNode>(children);
  if (open) lastChildrenRef.current = children;

  useEffect(() => {
    if (open) {
      setRendered(true);
      return;
    }
    const timer = window.setTimeout(() => setRendered(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open && !rendered) return null;

  return (
    <div
      className={`tm-composer-stack ${open ? "" : "pointer-events-none"}`}
      data-open={open ? "true" : "false"}
      inert={!open}
      aria-hidden={open ? undefined : "true"}
      onKeyDownCapture={(e) => {
        if (!open) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onClickCapture={(e) => {
        if (!open) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <div className="tm-composer-stack__inner">
        {open ? children : null}
      </div>
    </div>
  );
}
