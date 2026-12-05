/**
 * The non-secret slice of local settings a diagnostics bundle may carry.
 * Anything provider-, endpoint- or key-shaped stays out by construction: the
 * snapshot reads only these keys, so a new secret setting can never leak in
 * by accident.
 */
const ALLOWLIST = [
  "vibegrid.colorScheme",
  "vibegrid.accentColor",
  "vibegrid.followUpBehavior",
  "vibegrid.fileTabMode",
  "vibegrid.tabAnimationsEnabled",
  "vibegrid.notesEnabled",
  "vibegrid.monosEnabled",
  "vibegrid.coldResumeEnabled",
  "vibegrid.closeToTray",
  "vibegrid.diffViewer",
  "vibegrid.formatOnSave",
  "vibegrid.autosave",
  "vibegrid.idleAgentLimit",
  "vibegrid.liveAgentsEnabled",
  "vibegrid.projectRailOpen",
] as const;

export function diagnosticsStateSnapshot(): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const key of ALLOWLIST) {
    const value = localStorage.getItem(key);
    if (value !== null) snapshot[key] = value;
  }
  return snapshot;
}
