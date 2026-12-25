import { useEffect, useState } from "react";
import { formatDurationShort } from "../model/teammateThread.logic";

export function LiveElapsedTimer({
  startedAt,
  active = true,
  className = "tm-card__meta",
}: {
  readonly startedAt: number;
  readonly active?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active, startedAt]);
  const ms = Math.max(0, (active ? now : startedAt + 1) - startedAt);
  return <span className={className}>{formatDurationShort(ms)}</span>;
}
