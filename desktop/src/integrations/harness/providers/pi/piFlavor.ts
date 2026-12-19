import type { HarnessId } from "../../../../features/sessions/model/session";
import { resolveOmpBinary, resolvePiBinary } from "../../core/child";

export type PiFlavor = {
  id: HarnessId;
  label: string;
  resolveBinary: () => Promise<{ path: string }>;
  resumeFlag: string;
  isolateFlags: readonly string[];
  planTools: readonly string[];
  probeChildId: string;
  textChildId: string;
};

export const PI_FLAVOR: PiFlavor = {
  id: "pi",
  label: "Pi",
  resolveBinary: resolvePiBinary,
  resumeFlag: "--session",
  isolateFlags: ["--no-tools", "--no-skills", "--no-context-files"],
  planTools: ["read", "grep", "find", "ls"],
  probeChildId: "vibegrid-pi-probe",
  textChildId: "vibegrid-pi-text",
};

// EXTERNAL(omp CLI): omp 18.0.6 uses --resume and --no-rules where Pi uses --session and
// --no-context-files.
export const OMP_FLAVOR: PiFlavor = {
  id: "omp",
  label: "omp",
  resolveBinary: resolveOmpBinary,
  resumeFlag: "--resume",
  isolateFlags: ["--no-tools", "--no-skills", "--no-rules"],
  planTools: ["read", "grep", "glob", "lsp"],
  probeChildId: "vibegrid-omp-probe",
  textChildId: "vibegrid-omp-text",
};
