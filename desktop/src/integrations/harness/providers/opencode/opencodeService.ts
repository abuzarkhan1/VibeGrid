import { registerBrowserSession } from "../../../../platform/tauri/browser";
import { execChild } from "../../core/child";

export type OpenCodeV2Service = {
  url: string;
  password: string;
};

export function parseOpenCodeServiceUrl(output: string): string | null {
  for (const line of output.split("\n")) {
    const match = line
      .trim()
      .match(/^(https?:\/\/(?:127\.0\.0\.1|localhost):\d+)\/?$/i);
    if (match?.[1]) return match[1];
  }
  return null;
}

export async function resolveOpenCodeV2ServiceUrl(
  path: string,
  cwd: string,
): Promise<string> {
  const status = await execChild(
    path,
    ["service", "status"],
    cwd,
    "opencode",
  ).catch(() => "");
  const existing = parseOpenCodeServiceUrl(status);
  if (existing) return existing;

  const started = await execChild(path, ["service", "start"], cwd, "opencode").catch(
    (error: unknown) => {
      throw new Error(
        `Could not start the OpenCode background service: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    },
  );
  const fromStart = parseOpenCodeServiceUrl(started);
  if (fromStart) return fromStart;

  const refreshed = await execChild(path, ["service", "status"], cwd, "opencode");
  const url = parseOpenCodeServiceUrl(refreshed);
  if (url) return url;
  throw new Error("OpenCode background service did not report a local URL.");
}

export async function resolveOpenCodeV2Service(
  path: string,
  cwd: string,
): Promise<OpenCodeV2Service> {
  const url = await resolveOpenCodeV2ServiceUrl(path, cwd);
  const password = (
    await execChild(path, ["service", "get", "password"], cwd, "opencode")
  ).trim();
  if (!password) {
    throw new Error("OpenCode background service did not report a password.");
  }
  return { url, password };
}

/**
 * The v2 service runs outside VibeGrid's process tree and never inherits this
 * session's browser environment, so the host writes the browser into the
 * project config instead and the running service rereads it on `reload`.
 * Best effort: a turn still runs without the browser tools.
 */
export async function registerOpenCodeBrowser(
  path: string,
  cwd: string,
  sessionId: string,
): Promise<void> {
  try {
    await registerBrowserSession(sessionId, "opencode", cwd);
  } catch (error: unknown) {
    console.debug("[vibegrid] opencode browser registration", error);
    return;
  }
  try {
    await execChild(path, ["reload"], cwd, "opencode");
  } catch (error: unknown) {
    console.debug("[vibegrid] opencode reload after browser registration", error);
  }
}
