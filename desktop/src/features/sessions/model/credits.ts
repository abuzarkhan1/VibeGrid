import type { HarnessId } from "./session";

// EXTERNAL(WorkBuddy Code): The CLI reports credits spent but not the balance. This is the page its
// own out-of-credits error points to.
const BALANCE_URLS: Partial<Record<HarnessId, string>> = {
  codebuddy: "https://www.codebuddy.ai/profile/usage",
};

export function creditBalanceUrl(harness: HarnessId): string | undefined {
  return BALANCE_URLS[harness];
}

export function addCredits(current: number | undefined, amount: number): number {
  return Math.round(((current ?? 0) + amount) * 10_000) / 10_000;
}

export function formatCredits(value: number): string {
  if (value > 0 && value < 0.01) return "under 0.01 credits";
  const amount = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
  }).format(value);
  return `${amount} ${amount === "1" ? "credit" : "credits"}`;
}
