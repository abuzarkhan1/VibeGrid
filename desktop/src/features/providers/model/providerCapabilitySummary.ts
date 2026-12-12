import { PROVIDER_PARITY } from "./providerParity";
import type { HarnessId } from "../../sessions/model/session";

/**
 * What a provider can do beyond holding a conversation, in words a picker can
 * show. The parity matrix already records this; without a summary the interface
 * hides it, so a feature the provider cannot do just looks missing.
 */
export type CapabilitySummary = {
  /** Short labels, in the order they matter when choosing a provider. */
  labels: string[];
  /** No capability beyond a plain conversation. */
  bare: boolean;
};

/** The labels for a provider, or an empty summary for an unknown one. */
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

/** One line for a provider tab's tooltip: "Codex — fork, steering, accounts". */
export function capabilitySummaryText(
  harness: HarnessId,
  providerName: string,
): string {
  const { labels, bare } = capabilitySummary(harness);
  return bare
    ? `${providerName} — conversations only`
    : `${providerName} — ${labels.join(", ")}`;
}
