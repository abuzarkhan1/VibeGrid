import { registerBrowserSession } from "../../../../platform/tauri/browser";
import { canvasRegisterSession } from "../../../../features/canvas/model/canvasApi";
import { loadCanvasEnabled } from "../../../../features/settings/model/settings";
import { execChild, type HarnessAccount } from "../../core/child";

export type OpenCodeV2Service = {
  url: string;
  password: string;
};

function runService(
  path: string,
  args: string[],
  cwd: string,
  account?: HarnessAccount,
): Promise<string> {
  return account
    ? execChild(path, args, cwd, "opencode", undefined, account)
    : execChild(path, args, cwd, "opencode");
}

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
  account?: HarnessAccount,
): Promise<string> {
  const status = await runService(
    path,
    ["service", "status"],
    cwd,
    account,
  ).catch(() => "");
  const existing = parseOpenCodeServiceUrl(status);
  if (existing) return existing;

  const started = await runService(
    path,
    ["service", "start"],
    cwd,
    account,
  ).catch((error: unknown) => {
    throw new Error(
      `Could not start the OpenCode background service: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  });
  const fromStart = parseOpenCodeServiceUrl(started);
  if (fromStart) return fromStart;

  const refreshed = await runService(
    path,
    ["service", "status"],
    cwd,
    account,
  );
  const url = parseOpenCodeServiceUrl(refreshed);
  if (url) return url;
  throw new Error("OpenCode background service did not report a local URL.");
}

export async function resolveOpenCodeV2Service(
  path: string,
  cwd: string,
  account?: HarnessAccount,
): Promise<OpenCodeV2Service> {
  const url = await resolveOpenCodeV2ServiceUrl(path, cwd, account);
  const password = (
    await runService(path, ["service", "get", "password"], cwd, account)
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
  account?: HarnessAccount,
): Promise<void> {
  try {
    await registerBrowserSession(sessionId, "opencode", cwd);
  } catch (error: unknown) {
    console.debug("[vibegrid] opencode browser registration", error);
    return;
  }
  if (loadCanvasEnabled()) {
    try {
      await canvasRegisterSession(sessionId, "opencode", cwd);
    } catch (error: unknown) {
      // The canvas entry is best effort; the turn still runs without it.
      console.debug("[vibegrid] opencode canvas registration", error);
    }
  }
  try {
    await runService(path, ["reload"], cwd, account);
  } catch (error: unknown) {
    console.debug("[vibegrid] opencode reload after browser registration", error);
  }
}
