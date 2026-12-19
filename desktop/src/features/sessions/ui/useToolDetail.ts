import { createContext, useContext, useEffect, useState } from "react";
import { loadToolDetail } from "../data/sessionStore";
import type { Block } from "../model/session";

export const ToolDetailSession = createContext<string | undefined>(undefined);

const OUTPUT_UNAVAILABLE = "Output is no longer available.";

const stepOwners = new WeakMap<Block, { blockId: string; stepId: string }>();

export function ownStepBlock(block: Block, blockId: string, stepId: string) {
  stepOwners.set(block, { blockId, stepId });
  return block;
}

export type ToolDetail = {
  detail?: string;
  omitted: boolean;
  pending: boolean;
};

export function useToolDetail(block: Block, open: boolean): ToolDetail {
  const sessionId = useContext(ToolDetailSession);
  const inline = block.tool?.detail;
  const omitted = !inline && !!block.tool?.detailOmitted && !!sessionId;
  const owner = stepOwners.get(block);
  const blockId = owner?.blockId ?? block.id;
  const stepId = owner?.stepId;
  const key = `${sessionId}\0${blockId}\0${stepId ?? ""}`;
  const [loaded, setLoaded] = useState<{ key: string; detail: string }>();
  const fetched = loaded?.key === key ? loaded.detail : undefined;
  const fetching = omitted && open && fetched === undefined;
  useEffect(() => {
    if (!fetching || !sessionId) return;
    let cancelled = false;
    const settle = (detail: string | null) => {
      if (!cancelled) setLoaded({ key, detail: detail ?? OUTPUT_UNAVAILABLE });
    };
    loadToolDetail(sessionId, blockId, stepId).then(settle, () => settle(null));
    return () => {
      cancelled = true;
    };
  }, [fetching, sessionId, blockId, stepId, key]);
  if (!omitted) return { detail: inline, omitted: false, pending: false };
  return { detail: fetched, omitted: true, pending: fetching };
}
