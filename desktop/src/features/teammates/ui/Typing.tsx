import { useEffect, useMemo, useState } from "react";
import type { Block } from "../../sessions/model/session";
import type { MascotShape } from "../model/types";
import type { StepNames } from "../model/stepWords";
import { blockTime, mateTyping } from "../model/teammateThread.logic";
import { Mascot } from "../kit/Mascot";
import { LiveElapsedTimer } from "./LiveElapsedTimer";

export function Typing({
  running,
  blocks,
  shape,
  color,
  seed,
  main,
  names,
}: {
  readonly running: boolean;
  readonly blocks: readonly Block[];
  readonly shape: MascotShape;
  readonly color: string;
  readonly seed?: string | undefined;
  readonly main?: boolean | undefined;
  readonly names?: StepNames | undefined;
}) {
  const typing = useMemo(() => mateTyping({ running, blocks, names }), [running, blocks, names]);
  const startedAt = useMemo(() => {
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i]!.role === "user") return blockTime(blocks[i]!, Date.now());
    }
    return Date.now();
  }, [blocks]);
  const [now, setNow] = useState(() => Date.now());
  const [showTimer, setShowTimer] = useState(false);

  useEffect(() => {
    if (!typing.answering) return;
    setNow(Date.now());
    setShowTimer(Date.now() - startedAt >= 6000);
    const interval = setInterval(() => setNow(Date.now()), 1000);
    const timer = setTimeout(() => setShowTimer(true), Math.max(0, startedAt + 6000 - Date.now()));
    return () => {
      clearInterval(interval);
      clearTimeout(timer);
    };
  }, [typing.answering, startedAt]);

  if (!typing.answering) return null;

  const elapsed = now - startedAt;
  let label = "Reading your message";
  if (typing.step) label = typing.step;
  else if (elapsed >= 2400) label = typing.toolCount > 0 ? "Reviewing the result" : "Preparing a reply";
  else if (elapsed >= 1000) label = "Reviewing the context";

  return (
    <div className="tm-typing" aria-live="polite" aria-label="Teammate is working">
      <div className="tm-typing__dots" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <div className="tm-typing__step">
        <Mascot shape={shape} color={color} size={14} mood="working" seed={seed} main={main} />
        <span className="tm-shimmer truncate" key={label}>{label}</span>
        {showTimer ? <LiveElapsedTimer startedAt={startedAt} className="tm-typing__elapsed" /> : null}
      </div>
    </div>
  );
}
