import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_ERROR_CODES,
  CONTRACT_EVENT_NAMES,
  CONTRACT_FEATURES,
  CONTRACT_KIND_LABELS,
  CONTRACT_OUTCOMES,
  CONTRACT_PLATFORMS,
  CONTRACT_PROVIDERS,
  CONTRACT_SCHEDULE_TYPES,
  FEATURE_ACTIONS,
} from "./contract-enums.gen";

type CanonicalContract = {
  platforms: string[];
  eventNames: string[];
  features: string[];
  providers: string[];
  errorCodes: string[];
  outcomes: string[];
  scheduleTypes: string[];
  kindLabels: string[];
  featureActions: Record<string, string>;
};

const testDir = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(testDir, "..", "..", "..");
const repoRoot = path.resolve(desktopRoot, "..");

function readContract(dir: string): CanonicalContract {
  return JSON.parse(fs.readFileSync(path.join(dir, "contracts/telemetry-contract.json"), "utf8")) as CanonicalContract;
}

function walkSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSources(full));
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.includes(".test.") &&
      !entry.name.includes(".spec.") &&
      entry.name !== "contract-enums.gen.ts"
    ) {
      out.push(full);
    }
  }
  return out;
}

describe("telemetry contract parity", () => {
  const canonical = readContract(repoRoot);

  it("matches generated desktop enums byte-for-byte with canonical contract", () => {
    expect([...CONTRACT_PLATFORMS]).toEqual(canonical.platforms);
    expect([...CONTRACT_EVENT_NAMES]).toEqual(canonical.eventNames);
    expect([...CONTRACT_FEATURES]).toEqual(canonical.features);
    expect([...CONTRACT_PROVIDERS]).toEqual(canonical.providers);
    expect([...CONTRACT_ERROR_CODES]).toEqual(canonical.errorCodes);
    expect([...CONTRACT_OUTCOMES]).toEqual(canonical.outcomes);
    expect([...CONTRACT_SCHEDULE_TYPES]).toEqual(canonical.scheduleTypes);
    expect([...CONTRACT_KIND_LABELS]).toEqual(canonical.kindLabels);
    expect(FEATURE_ACTIONS).toEqual(canonical.featureActions);
  });

  it("matches the admin contract copy when present in the workspace", () => {
    const adminContractPath = path.join(repoRoot, "admin", "contracts", "telemetry-contract.json");
    if (!fs.existsSync(adminContractPath)) return;
    expect(readContract(path.join(repoRoot, "admin"))).toEqual(canonical);
  });

  it("only emits contract-valid literal feature/action pairs from TypeScript", () => {
    const files = walkSources(path.join(desktopRoot, "src"));
    const actionPairs: [string, string, string][] = [];
    const features: [string, string][] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      for (const match of text.matchAll(/trackFeatureAction\(\s*(["'`])([^"'`]+)\1\s*,\s*(["'`])([^"'`]+)\3/g)) {
        actionPairs.push([path.relative(desktopRoot, file), match[2], match[4]]);
      }
      for (const match of text.matchAll(/trackFeature\(\s*(["'`])([^"'`]+)\1/g)) {
        features.push([path.relative(desktopRoot, file), match[2]]);
      }
    }
    for (const [file, feature, action] of actionPairs) {
      expect(canonical.featureActions[action], `${file}: ${action}`).toBe(feature);
    }
    expect(actionPairs.length).toBeGreaterThan(20);
    for (const [file, feature] of features) {
      expect(canonical.features, `${file}: ${feature}`).toContain(feature);
    }
  });
});
