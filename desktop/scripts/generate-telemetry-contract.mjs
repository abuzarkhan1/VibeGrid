import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(SCRIPT_DIR, "..");
const contractPath = path.resolve(desktopRoot, "..", "contracts", "telemetry-contract.json");
const outPath = path.join(desktopRoot, "src", "features", "telemetry", "contract-enums.gen.ts");

export function renderContractEnums(contract) {
  const arrays = [
    ["CONTRACT_PLATFORMS", contract.platforms],
    ["CONTRACT_EVENT_NAMES", contract.eventNames],
    ["CONTRACT_FEATURES", contract.features],
    ["CONTRACT_PROVIDERS", contract.providers],
    ["CONTRACT_ERROR_CODES", contract.errorCodes],
    ["CONTRACT_OUTCOMES", contract.outcomes],
    ["CONTRACT_SCHEDULE_TYPES", contract.scheduleTypes],
    ["CONTRACT_KIND_LABELS", contract.kindLabels],
  ];
  const lines = [];
  for (const [name, values] of arrays) {
    if (!Array.isArray(values) || values.some((v) => typeof v !== "string")) {
      throw new Error(`Invalid enum array for ${name}`);
    }
    lines.push(`export const ${name} = ${JSON.stringify(values)} as const;`);
  }
  const featureActions = Object.entries(contract.featureActions ?? {});
  if (!featureActions.length) throw new Error("featureActions must be a non-empty map");
  lines.push("export const FEATURE_ACTIONS = {");
  for (const [action, feature] of featureActions) {
    lines.push(`  ${JSON.stringify(action)}: ${JSON.stringify(feature)},`);
  }
  lines.push("} as const satisfies Record<string, (typeof CONTRACT_FEATURES)[number]>;");
  lines.push("");
  return lines.join("\n");
}

function main() {
  const contract = JSON.parse(fs.readFileSync(contractPath, "utf8"));
  const output = renderContractEnums(contract);
  if (process.argv.includes("--check")) {
    const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
    if (current !== output) {
      console.error("Telemetry contract enums are stale. Run: npm run telemetry-contract:gen");
      process.exit(1);
    }
    console.log("Desktop telemetry contract enums are up to date.");
    return;
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, output, "utf8");
  console.log(`Wrote ${path.relative(desktopRoot, outPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
