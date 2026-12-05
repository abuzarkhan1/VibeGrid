// FILE: providerFailure.ts
// Purpose: Name an edge/Cloudflare refusal that reached a provider turn, so a
//          chat shows what happened instead of an opaque API error string.
// Layer: Harness core (pure)
// Exports: classifyProviderFailure

/** The first Ray ID in a provider error, when the edge supplied one. */
export function cloudflareRayId(message: string): string | undefined {
  return (
    /(?:cf-ray|ray id)\s*[:=]?\s*([a-z0-9][a-z0-9-]{7,})/i.exec(message)?.[1] ??
    undefined
  );
}

/**
 * A provider turn that failed behind Cloudflare keeps the edge's own category:
 * a blocked request is retryable in a moment, and the Ray ID is what an operator
 * needs to look it up. Anything else is passed through untouched — a guessed
 * cause is worse than the provider's own words.
 */
export function classifyProviderFailure(
  provider: "Claude" | "Codex" | string,
  message: string,
): string {
  const text = message.trim();
  if (!text) return text;
  const edge =
    /\bcloudflare\b/i.test(text) ||
    /\bcf-ray\b/i.test(text) ||
    /ray id/i.test(text) ||
    /just a moment/i.test(text) ||
    /\berror code[: ]+10\d\d\b/i.test(text);
  if (!edge) return text;
  const blocked = /\b403\b/.test(text) || /forbidden/i.test(text) || /blocked/i.test(text);
  if (!blocked) return text;
  const ray = cloudflareRayId(text);
  return `${provider} was blocked by a network edge (HTTP 403${
    ray ? `, Cloudflare Ray ID ${ray}` : ""
  }). Retry in a moment; if it keeps happening, check the network between this computer and ${provider}.`;
}
