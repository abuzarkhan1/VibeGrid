import type { TeammateProfile, TeammateWatch } from "./types";

export type WatchScheduleKind =
  | "interval"
  | "daily"
  | "weekdays"
  | "weekly"
  | "cron"
  | "once";

export type WatchGateKind =
  | "none"
  | "url"
  | "branch-head"
  | "pr-checks"
  | "pr-comments"
  | "ci-failure"
  | "file-pattern"
  | "daily-digest"
  | "check-script";

export type WatchFormValues = {
  title: string;
  prompt: string;
  modelOverride?: string;
  quiet?: boolean;
  scheduleType: WatchScheduleKind;
  minutes: number;
  immediate: boolean;
  time: string;
  day: number;
  expr: string;
  runAtMs: number | null;
  gateType: WatchGateKind;
  url: string;
  branch: string;
  remote: string;
  prNumber: number | null;
  filePattern: string;
  scriptName: string;
  cwd: string;
};

export const DEFAULT_WATCH_FORM: WatchFormValues = {
  title: "",
  prompt: "",
  scheduleType: "interval",
  minutes: 30,
  immediate: false,
  time: "09:00",
  day: 1,
  expr: "",
  runAtMs: null,
  gateType: "none",
  url: "",
  branch: "",
  remote: "origin",
  prNumber: null,
  filePattern: "",
  scriptName: "",
  cwd: "",
};

export function buildWatchFromForm(
  values: WatchFormValues,
  profile: Pick<TeammateProfile, "id" | "sessionId">,
  nowMs = Date.now(),
): TeammateWatch {
  const title = values.title.trim();
  const prompt = values.prompt.trim();
  if (!title) throw new Error("Give the watch a short title.");
  if (title.length > 200) throw new Error("Watch title must be at most 200 characters.");
  if (!prompt) throw new Error("Describe what the teammate should do when the watch wakes.");

  let schedule: { type: string; [key: string]: unknown };
  switch (values.scheduleType) {
    case "interval": {
      const minutes = Number(values.minutes);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10_080) {
        throw new Error("Interval minutes must be between 1 and 10080.");
      }
      schedule = { type: "interval", minutes, immediate: Boolean(values.immediate) };
      break;
    }
    case "daily":
    case "weekdays":
    case "weekly": {
      const time = values.time.trim();
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        throw new Error("Enter the time as HH:MM (24-hour).");
      }
      if (values.scheduleType === "weekly") {
        const day = Math.trunc(Number(values.day));
        if (!Number.isFinite(day) || day < 0 || day > 6) {
          throw new Error("Choose a valid weekday.");
        }
        schedule = { type: "weekly", time, day };
      } else {
        schedule = { type: values.scheduleType, time };
      }
      break;
    }
    case "cron": {
      const expr = values.expr.trim();
      if (expr.split(/\s+/).length !== 5) {
        throw new Error("Cron schedule needs 5 fields (minute hour day month weekday).");
      }
      schedule = { type: "cron", expr };
      break;
    }
    case "once": {
      const runAt = values.runAtMs;
      if (runAt == null || !Number.isFinite(runAt) || runAt <= nowMs) {
        throw new Error("Choose a one-time check-back time in the future.");
      }
      schedule = { type: "once", runAt: Math.trunc(runAt) };
      break;
    }
    default:
      throw new Error("Unsupported watch schedule.");
  }

  const watchGate = values.gateType === "none" ? null : gateConfig(values);

  return {
    watchId: crypto.randomUUID(),
    teammateId: profile.id,
    sessionId: profile.sessionId,
    title,
    prompt,
    enabled: true,
    schedule: {...schedule,...(values.modelOverride?.trim()?{modelOverride:values.modelOverride.trim()}:{}),...(values.quiet===false?{quiet:false}:{})},
    ...(watchGate ? { watchGate } : {}),
    createdAt: nowMs,
    updatedAt: nowMs,
  };
}

function gateConfig(values: WatchFormValues): Record<string, unknown> {
  const cwd = values.cwd.trim();
  if (values.gateType === "url") {
    const raw = values.url.trim();
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error("Watch gate URL must be a valid https:// URL.");
    }
    if (parsed.protocol !== "https:") {
      throw new Error("Watch gate URL must use https://.");
    }
    if (parsed.username || parsed.password) {
      throw new Error("Watch gate URL cannot contain credentials.");
    }
    return { type: "url", url: raw };
  }
  if (values.gateType === "branch-head") {
    const remote = values.remote.trim() || "origin";
    if (!/^[A-Za-z0-9._-]+$/.test(remote)) {
      throw new Error("Remote name may only use letters, digits, dot, dash and underscore.");
    }
    return {
      type: "branch-head",
      ...(values.branch.trim() ? { branch: values.branch.trim() } : {}),
      remote,
      ...(cwd ? { cwd } : {}),
    };
  }
  if (
    values.gateType === "pr-checks" ||
    values.gateType === "pr-comments" ||
    values.gateType === "ci-failure"
  ) {
    const number = values.prNumber == null ? 0 : Math.trunc(Number(values.prNumber));
    if (!Number.isFinite(number) || number <= 0) {
      throw new Error("Enter a positive pull request number.");
    }
    return { type: values.gateType, number, ...(cwd ? { cwd } : {}) };
  }
  if (values.gateType === "file-pattern") {
    const pattern = values.filePattern.trim();
    if (!pattern) {
      throw new Error("Enter a relative file or glob pattern to watch (e.g. prisma/schema.prisma).");
    }
    return { type: "file-pattern", pattern, ...(cwd ? { cwd } : {}) };
  }
  if (values.gateType === "daily-digest") {
    return { type: "daily-digest", ...(cwd ? { cwd } : {}) };
  }
  if (values.gateType === "check-script") {
    const script = values.scriptName.trim();
    if (!script || script.includes("/") || script.includes("\\") || script.includes("..")) {
      throw new Error("Enter a plain script filename inside .vibegrid/watch-scripts (e.g. check-ci.sh).");
    }
    return { type: "check-script", script, ...(cwd ? { cwd } : {}) };
  }
  throw new Error("Unsupported watch gate.");
}
