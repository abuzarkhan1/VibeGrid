import { PROVIDER_PARITY } from "./providerParity";
import type { HarnessId } from "../../sessions/model/session";

export type CapabilitySummary = {
  labels: string[];
  bare: boolean;
};

export function capabilitySummary(harness: HarnessId): CapabilitySummary {
  const parity = PROVIDER_PARITY[harness];
  if (!parity) return { labels: [], bare: true };
  const labels: string[] = [];
  if (parity.forkMode === "native") labels.push("fork");
  else if (parity.forkMode === "seeded") labels.push("seeded fork");
  if (parity.steering) labels.push("steering");
  if (parity.accounts) labels.push("accounts");
  if (parity.accountProfiles) labels.push("account profiles");
  if (parity.additionalFolders) labels.push("extra folders");
  return { labels, bare: labels.length === 0 };
}

export function capabilitySummaryText(
  harness: HarnessId,
  providerName: string,
): string {
  const { labels, bare } = capabilitySummary(harness);
  return bare
    ? `${providerName} — conversations only`
    : `${providerName} — ${labels.join(", ")}`;
}
