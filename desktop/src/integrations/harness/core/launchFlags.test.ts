import { describe, expect, it } from "vitest";
import { HARNESSES } from "../../../features/sessions/model/session";
import type { RuntimeMode } from "../../../features/sessions/model/session";
import {
  ACCESS_MODE_IDS,
  autonomyArgs,
  effectiveAutonomy,
  harnessAutonomyHint,
  LAUNCH_FLAGS,
  SANDBOX_CAPABILITIES,
  sandboxCapability,
  sandboxFlag,
  supportsAutonomousFlag,
} from "./launchFlags";
import { runtimeModeToPermission } from "../providers/claude/claudeProtocol";
import { runtimeModeToCodexConfig } from "../providers/codex/codexProtocol";
import {
  grokSessionNewParams,
  grokSpawnArgs,
} from "../providers/grok/grokProtocol";
import { buildOpenCodePermissionRules } from "../providers/opencode/opencodeProtocol";
import { buildPiSpawnArgs } from "../providers/pi/piProtocol";
import { hermesModeId } from "../providers/hermes/hermesProtocol";
import { antigravityModeId } from "../providers/antigravity/antigravityProtocol";
import { devinModeId } from "../providers/devin/devinProtocol";
import { kimiModeId } from "../providers/kimi/kimiProtocol";
import { commandcodeModeId } from "../providers/commandcode/commandcodeProtocol";
import { minimaxModeId } from "../providers/minimax/minimaxProtocol";
import { alysisModeId } from "../providers/alysis/alysisProtocol";
import { OMP_FLAVOR, PI_FLAVOR } from "../providers/pi/piFlavor";

const RUNTIME_MODES: RuntimeMode[] = [
  "supervised",
  "auto-accept-edits",
  "auto",
  "full-access",
];

const FLAG_HARNESSES = [
  "claude",
  "codex",
  "cursor",
  "grok",
  "antigravity",
  "devin",
  "stepcode",
  "codebuddy",
] as const;

describe("LAUNCH_FLAGS", () => {
  it("covers every harness", () => {
    for (const id of HARNESSES) {
      expect(LAUNCH_FLAGS[id], `missing entry for ${id}`).toBeDefined();
    }
    expect(Object.keys(LAUNCH_FLAGS)).toHaveLength(HARNESSES.length);
  });

  it("gives every entry a source and a verification date", () => {
    for (const id of HARNESSES) {
      const entry = LAUNCH_FLAGS[id];
      expect(entry.source, `${id} source`).toMatch(/^https?:\/\//);
      expect(entry.verified, `${id} verified`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("only carries a flag on flag-mode harnesses", () => {
    for (const id of HARNESSES) {
      const entry = LAUNCH_FLAGS[id];
      if (entry.mode === "flag") {
        expect(entry.flag, `${id} flag`).toMatch(/^--/);
      } else {
        expect(entry.flag, `${id} has no flag`).toBeUndefined();
      }
    }
  });

  it("gives every non-flag harness a launcher hint", () => {
    for (const id of HARNESSES) {
      const entry = LAUNCH_FLAGS[id];
      if (entry.mode === "flag") {
        expect(entry.hint).toBeUndefined();
      } else {
        expect(entry.hint, `${id} hint`).toBeTruthy();
      }
    }
  });
});

describe("supportsAutonomousFlag", () => {
  it("is true exactly for flag-mode harnesses", () => {
    for (const id of HARNESSES) {
      expect(supportsAutonomousFlag(id)).toBe(
        (FLAG_HARNESSES as readonly string[]).includes(id),
      );
    }
  });
});

describe("autonomyArgs", () => {
  it("appends the verified flag when autonomy is requested", () => {
    expect(autonomyArgs("claude", true)).toBe(
      "--dangerously-skip-permissions",
    );
    expect(autonomyArgs("codex", true)).toBe(
      "--dangerously-bypass-approvals-and-sandbox",
    );
    expect(autonomyArgs("devin", true)).toBe("--permission-mode dangerous");
  });

  it("returns nothing without autonomy or outside flag mode", () => {
    expect(autonomyArgs("claude", false)).toBe("");
    expect(autonomyArgs("pi", true)).toBe("");
    expect(autonomyArgs("omp", true)).toBe("");
    expect(autonomyArgs("hermes", true)).toBe("");
  });
});

describe("harnessAutonomyHint", () => {
  it("explains non-flag harnesses", () => {
    expect(harnessAutonomyHint("pi")).toMatch(/by default/);
    expect(harnessAutonomyHint("opencode")).toMatch(/config/);
    expect(harnessAutonomyHint("claude")).toBeUndefined();
  });
});

describe("effectiveAutonomy", () => {
  it("follows the switch for flag harnesses", () => {
    expect(effectiveAutonomy("claude", true)).toBe(true);
    expect(effectiveAutonomy("claude", false)).toBe(false);
    expect(effectiveAutonomy("devin", true)).toBe(true);
  });

  it("is always on for always-mode harnesses", () => {
    expect(effectiveAutonomy("pi", false)).toBe(true);
    expect(effectiveAutonomy("pi", true)).toBe(true);
  });

  it("is never on for config and unverified harnesses", () => {
    expect(effectiveAutonomy("opencode", true)).toBe(false);
    expect(effectiveAutonomy("fx", true)).toBe(false);
    expect(effectiveAutonomy("omp", true)).toBe(false);
    expect(effectiveAutonomy("hermes", true)).toBe(false);
  });
});

describe("grok fleet autonomy flag", () => {
  it("uses the verified --always-approve flag", () => {
    expect(autonomyArgs("grok", true)).toBe("--always-approve");
    expect(autonomyArgs("grok", false)).toBe("");
  });
});

describe("SANDBOX_CAPABILITIES", () => {
  it("covers every harness and every access level", () => {
    expect(Object.keys(SANDBOX_CAPABILITIES)).toHaveLength(HARNESSES.length);
    for (const id of HARNESSES) {
      const rows = SANDBOX_CAPABILITIES[id];
      expect(rows, `missing capabilities for ${id}`).toBeDefined();
      expect(Object.keys(rows).sort()).toEqual([...ACCESS_MODE_IDS].sort());
      for (const mode of ACCESS_MODE_IDS) {
        const row = sandboxCapability(id, mode);
        expect(row, `${id}/${mode}`).toBeDefined();
        expect(row.source, `${id}/${mode} source`).toMatch(/^https?:\/\//);
        expect(row.verified, `${id}/${mode} verified`).toMatch(
          /^\d{4}-\d{2}-\d{2}$/,
        );
      }
    }
  });

  it("names an exact flag for flag/rpc rows and never guesses for the rest", () => {
    for (const id of HARNESSES) {
      for (const mode of ACCESS_MODE_IDS) {
        const row = sandboxCapability(id, mode);
        if (row.mode === "flag" || row.mode === "rpc") {
          expect(row.flag, `${id}/${mode} needs a flag`).toBeTruthy();
          expect(sandboxFlag(id, mode), `${id}/${mode}`).toBe(row.flag);
        } else {
          expect(row.flag, `${id}/${mode} must not carry a flag`).toBeUndefined();
          expect(row.hint, `${id}/${mode} needs a hint`).toBeTruthy();
          expect(
            sandboxFlag(id, mode),
            `${id}/${mode} must not expose a guessed flag`,
          ).toBeUndefined();
        }
      }
    }
  });

  it("marks providers without a documented mechanism as unverified/unsupported", () => {
    for (const id of ["omp", "fx", "cursor", "kimi", "commandcode", "minimax", "alysis"] as const) {
      const row = sandboxCapability(id, "full-access");
      expect(row.mode, `${id} full-access mode`).not.toBe("flag");
    }
    for (const id of ["omp", "fx", "kimi", "commandcode", "minimax", "alysis"] as const) {
      expect(autonomyArgs(id, true), `${id} fleet args`).toBe("");
    }
    expect(autonomyArgs("cursor", true)).toBe("--force");
    for (const id of ["omp", "fx", "cursor"] as const) {
      expect(sandboxFlag(id, "full-access")).toBeUndefined();
    }
    for (const id of ["kimi", "commandcode", "minimax", "alysis"] as const) {
      expect(sandboxFlag(id, "full-access")).not.toMatch(/^--/);
    }
    for (const mode of RUNTIME_MODES) {
      expect(sandboxCapability("pi", mode).mode).toBe("always");
      expect(sandboxFlag("pi", mode)).toBeUndefined();
    }
    expect(sandboxCapability("omp", "full-access").mode).toBe("unverified");
    expect(sandboxCapability("omp", "full-access").hint).toMatch(/no documented/i);
  });

  it("matches the Claude runtime-mode flag mapping", () => {
    for (const mode of RUNTIME_MODES) {
      const row = sandboxCapability("claude", mode);
      expect(row.mode).toBe("flag");
      expect(row.flag).toContain(`--permission-mode ${runtimeModeToPermission(mode)}`);
    }
    expect(sandboxCapability("claude", "read-only").flag).toBe(
      "--permission-mode plan",
    );
    expect(sandboxCapability("claude", "full-access").flag).toContain(
      "--allow-dangerously-skip-permissions",
    );
  });

  it("matches the Codex thread config fields", () => {
    for (const mode of RUNTIME_MODES) {
      const config = runtimeModeToCodexConfig(mode);
      const row = sandboxCapability("codex", mode);
      expect(row.mode).toBe("rpc");
      expect(row.flag).toContain(
        `approvalPolicy="${config.approvalPolicy}"`,
      );
      expect(row.flag).toContain(
        `sandboxPolicy={"type":"${config.sandboxPolicy?.type}"}`,
      );
      if (config.approvalsReviewer) {
        expect(row.flag).toContain(
          `approvalsReviewer="${config.approvalsReviewer}"`,
        );
      }
    }
    const readOnly = sandboxCapability("codex", "read-only");
    expect(readOnly.flag).toContain('sandboxPolicy={"type":"readOnly"}');
    expect(readOnly.flag).toContain('approvalPolicy="never"');
  });

  it("matches the Grok spawn args and session/new meta", () => {
    expect(
      grokSpawnArgs({ model: "grok-4", plan: true }).join(" "),
    ).toContain("--permission-mode plan");
    expect(sandboxCapability("grok", "read-only").flag).toBe(
      "--permission-mode plan",
    );
    expect(grokSpawnArgs({ model: "grok-4", fullAccess: true })).toContain(
      "--always-approve",
    );
    expect(sandboxCapability("grok", "full-access").flag).toContain(
      "--always-approve",
    );
    expect(grokSessionNewParams("/tmp/x", "auto")._meta).toEqual({
      autoMode: true,
    });
    expect(sandboxCapability("grok", "auto").flag).toBe(
      "session/new _meta.autoMode=true",
    );
    expect(grokSessionNewParams("/tmp/x", "full-access")._meta).toEqual({
      yoloMode: true,
    });
  });

  it("matches the OpenCode permission rules", () => {
    const expected: Record<RuntimeMode, string> = {
      supervised: "session.permission=ask-all",
      "auto-accept-edits": "session.permission=edit:allow, *:ask",
      auto: "session.permission=edit:allow, read:allow, *:ask",
      "full-access": "session.permission=*:allow",
    };
    for (const mode of RUNTIME_MODES) {
      const rules = buildOpenCodePermissionRules(mode);
      expect(rules.length).toBeGreaterThan(0);
      expect(sandboxCapability("opencode", mode).flag).toBe(expected[mode]);
    }
    expect(
      buildOpenCodePermissionRules("full-access")[0],
    ).toEqual({ permission: "*", pattern: "*", action: "allow" });
  });

  it("matches the Pi family read-only tool flags", () => {
    const piArgs = buildPiSpawnArgs(PI_FLAVOR, { plan: true });
    const piFlag = piArgs.slice(piArgs.indexOf("--tools")).join(" ");
    expect(sandboxCapability("pi", "read-only").flag).toBe(piFlag);
    expect(sandboxCapability("pi", "read-only").flag).toBe(
      "--tools read,grep,find,ls",
    );

    const ompArgs = buildPiSpawnArgs(OMP_FLAVOR, { plan: true });
    const ompFlag = ompArgs.slice(ompArgs.indexOf("--tools")).join(" ");
    expect(sandboxCapability("omp", "read-only").flag).toBe(ompFlag);
    expect(sandboxCapability("omp", "read-only").flag).toBe(
      "--tools read,grep,glob,lsp",
    );
  });

  it("matches the Hermes mode ids", () => {
    expect(hermesModeId("supervised")).toBe("default");
    expect(hermesModeId("auto-accept-edits")).toBe("accept_edits");
    expect(hermesModeId("auto")).toBe("default");
    expect(hermesModeId("full-access")).toBe("dont_ask");
    expect(sandboxCapability("hermes", "supervised").flag).toContain(
      "modeId=default",
    );
    expect(sandboxCapability("hermes", "auto-accept-edits").flag).toContain(
      "modeId=accept_edits",
    );
    expect(sandboxCapability("hermes", "auto").flag).toContain(
      "modeId=default",
    );
  });

  it("matches the Antigravity mode ids including advertised yolo", () => {
    expect(antigravityModeId("auto-accept-edits", false, ["accept-edits"])).toBe(
      "accept-edits",
    );
    expect(sandboxCapability("antigravity", "auto-accept-edits").flag).toContain(
      "modeId=accept-edits",
    );
    expect(antigravityModeId("full-access", false, ["default", "yolo"])).toBe(
      "yolo",
    );
    expect(sandboxCapability("antigravity", "full-access").flag).toContain(
      "modeId=yolo",
    );
    expect(sandboxCapability("antigravity", "full-access").hint).toMatch(
      /falls back/i,
    );
  });

  it("matches the Devin mode ids and supervised ask rule", () => {
    expect(devinModeId("full-access")).toBe("bypass");
    expect(devinModeId("auto")).toBe("smart");
    expect(devinModeId("supervised")).toBe("accept-edits");
    expect(sandboxCapability("devin", "full-access").flag).toContain(
      "modeId=bypass",
    );
    expect(sandboxCapability("devin", "auto").flag).toContain("modeId=smart");
    expect(sandboxCapability("devin", "supervised").flag).toContain(
      "permissions.ask=Write(**)",
    );
  });

  it("matches the shared ACP providers' safe default mode", () => {
    for (const [id, modeId] of [
      ["kimi", kimiModeId],
      ["commandcode", commandcodeModeId],
      ["minimax", minimaxModeId],
    ] as const) {
      expect(modeId("full-access", false, ["default"])).toBe("default");
      expect(modeId("supervised", true, ["plan", "default"])).toBe("plan");
      expect(sandboxCapability(id, "supervised").flag).toContain(
        "modeId=default",
      );
      expect(sandboxCapability(id, "read-only").flag).toContain(
        "modeId=plan (must be advertised)",
      );
    }
    expect(alysisModeId("supervised", true, ["default", "auto", "read_only"])).toBe("read_only");
    expect(alysisModeId("full-access", false, ["default", "auto", "read_only"])).toBe("auto");
    expect(alysisModeId("full-access", true, ["default", "auto"])).toBe("default");
    expect(sandboxCapability("alysis", "read-only").flag).toContain(
      "modeId=read_only (must be advertised)",
    );
    expect(sandboxCapability("alysis", "full-access").flag).toContain(
      "modeId=auto",
    );
  });
});
