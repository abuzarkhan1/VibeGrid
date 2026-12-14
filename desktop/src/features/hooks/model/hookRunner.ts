import type { HookBackend } from "./hookBackend";
import { clampHookTimeout } from "./hookConfig";
import type {
  HookCommandRequest,
  HookCommandResult,
  HookDecision,
  HookDefinition,
  HookPayload,
  HookRunRecord,
} from "./types";

/** Extra time the JS guard allows the native runner before giving up on it. */
export const HOOK_RUNNER_GRACE_MS = 1_000;

export function buildHookEnvironment(
  hook: HookDefinition,
  payload: HookPayload,
): Record<string, string> {
  const env: Record<string, string> = {
    VIBEGRID_HOOK_EVENT: payload.event,
    VIBEGRID_HOOK_ID: hook.id,
    VIBEGRID_HOOK_WORKSPACE: payload.workspace,
    VIBEGRID_HOOK_CWD: payload.cwd,
  };
  if (payload.sessionId) env.VIBEGRID_HOOK_SESSION_ID = payload.sessionId;
  if (payload.provider) env.VIBEGRID_HOOK_PROVIDER = payload.provider;
  if (payload.turnId) env.VIBEGRID_HOOK_TURN_ID = payload.turnId;
  return env;
}

export function buildHookRequest(
  hook: HookDefinition,
  payload: HookPayload,
): HookCommandRequest {
  return {
    command: hook.command,
    cwd: payload.cwd,
    timeoutMs: clampHookTimeout(hook.timeoutMs),
    env: buildHookEnvironment(hook, payload),
    stdin: JSON.stringify(payload),
  };
}

/** Parse a gate decision from stdout: whole output or the last JSON line. */
export function parseHookDecision(stdout: string): HookDecision | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  const candidates = [trimmed, ...trimmed.split(/\r?\n/).reverse()];
  for (const candidate of candidates) {
    const text = candidate.trim();
    if (!text.startsWith("{")) continue;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      continue;
    }
    if (typeof value !== "object" || value === null) continue;
    const record = value as Record<string, unknown>;
    const decision =
      record.decision === "allow" ||
      record.decision === "deny" ||
      record.decision === "modify"
        ? record.decision
        : undefined;
    const reason =
      typeof record.reason === "string" ? record.reason.trim() : undefined;
    const promptSuffix =
      typeof record.promptSuffix === "string" && record.promptSuffix.trim()
        ? record.promptSuffix
        : undefined;
    if (!decision && !reason && !promptSuffix) continue;
    return {
      ...(decision ? { decision } : {}),
      ...(reason ? { reason } : {}),
      ...(promptSuffix ? { promptSuffix } : {}),
    };
  }
  return null;
}

function failureMessage(result: HookCommandResult): string {
  if (result.timedOut) return result.error ?? "Hook timed out";
  if (result.error) return result.error;
  const stderr = result.stderr.trim();
  if (stderr) return stderr.slice(0, 500);
  if (result.exitCode != null) return `Hook exited with code ${result.exitCode}`;
  return "Hook failed";
}

/**
 * Run one hook command through the injected backend with a JS-side timeout
 * guard, so a stuck backend can never hang a turn. Never throws: failures are
 * returned in the record and handled by the runtime's failure policy.
 */
export async function runHookCommand(
  hook: HookDefinition,
  payload: HookPayload,
  backend: HookBackend,
  options: {
    now?: () => number;
    graceMs?: number;
  } = {},
): Promise<{ record: HookRunRecord; result: HookCommandResult; decision: HookDecision | null }> {
  const now = options.now ?? Date.now;
  const startedAt = now();
  const request = buildHookRequest(hook, payload);
  const grace = options.graceMs ?? HOOK_RUNNER_GRACE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let result: HookCommandResult;
  try {
    const timeoutGuard = new Promise<HookCommandResult>((resolve) => {
      timer = setTimeout(
        () =>
          resolve({
            ok: false,
            exitCode: null,
            stdout: "",
            stderr: "",
            timedOut: true,
            durationMs: now() - startedAt,
            error: `Hook timed out after ${request.timeoutMs} ms`,
          }),
        request.timeoutMs + grace,
      );
    });
    result = await Promise.race([
      backend.run(request).catch(
        (error: unknown): HookCommandResult => ({
          ok: false,
          exitCode: null,
          stdout: "",
          stderr: "",
          timedOut: false,
          durationMs: now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        }),
      ),
      timeoutGuard,
    ]);
  } catch (error) {
    result = {
      ok: false,
      exitCode: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      durationMs: now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  const durationMs =
    typeof result.durationMs === "number" ? result.durationMs : now() - startedAt;
  const normalized: HookCommandResult = { ...result, durationMs };
  const decision = parseHookDecision(normalized.stdout);
  const failed =
    normalized.timedOut ||
    Boolean(normalized.error) ||
    !normalized.ok ||
    normalized.exitCode !== 0;
  const record: HookRunRecord = {
    id: `${hook.id}:${startedAt}:${Math.random().toString(36).slice(2, 8)}`,
    hookId: hook.id,
    event: payload.event,
    ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
    status: normalized.timedOut ? "timeout" : failed ? "failed" : "ok",
    ...(failed ? { message: failureMessage(normalized) } : {}),
    timestamp: startedAt,
    durationMs,
  };
  return { record, result: normalized, decision };
}
