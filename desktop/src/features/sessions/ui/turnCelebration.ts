import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

const FRESH_MS = 4000;

const celebrated = new Set<string>();

export function shouldCelebrateTurn(
  blockId: string,
  startedAt: number | undefined,
  now: number,
): boolean {
  if (startedAt == null || celebrated.has(blockId)) return false;
  const age = now - startedAt;
  return age >= 0 && age < FRESH_MS;
}

export function useTurnCelebration(
  blockId: string,
  startedAt: number | undefined,
  durationMs: number,
): boolean {
  const [fresh] = useState(() =>
    shouldCelebrateTurn(blockId, startedAt, Date.now()),
  );
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!fresh) return;
    celebrated.add(blockId);
    const timer = setTimeout(() => setDone(true), durationMs);
    return () => clearTimeout(timer);
  }, [blockId, fresh, durationMs]);

  return fresh && !done;
}

export type CelebrationBox = { width: number; height: number };

export function useCelebrationBox(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
): CelebrationBox | null {
  const [box, setBox] = useState<CelebrationBox | null>(null);

  useLayoutEffect(() => {
    if (!active || !ref.current) return;
    const { width, height } = ref.current.getBoundingClientRect();
    setBox({ width, height });
  }, [active, ref]);

  return box;
}
