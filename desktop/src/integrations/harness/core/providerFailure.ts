export function cloudflareRayId(message: string): string | undefined {
  return (
    /(?:cf-ray|ray id)\s*[:=]?\s*([a-z0-9][a-z0-9-]{7,})/i.exec(message)?.[1] ??
    undefined
  );
}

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
