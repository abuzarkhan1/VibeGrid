// FILE: tsConfigOptions.ts
// Purpose: Turns the nearest project tsconfig/jsconfig into compiler options for
//          the editor's language service. The worker never reads the disk, so
//          `extends` and file lists are not resolved; the config's own
//          compilerOptions and the editor defaults are what the service honours.
// Layer: Editor language intelligence

import ts from "typescript";

import { DEFAULT_COMPILER_OPTIONS } from "./tsService";

export type TsConfigInput = {
  path: string;
  text: string;
};

function configDirectory(configPath: string): string {
  const normalized = configPath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? "" : normalized.slice(0, slash);
}

export function compilerOptionsFromTsConfig(
  config: TsConfigInput,
): ts.CompilerOptions | null {
  const parsed = ts.parseConfigFileTextToJson(config.path, config.text);
  if (parsed.error || !parsed.config) return null;
  const converted = ts.convertCompilerOptionsFromJson(
    parsed.config.compilerOptions ?? {},
    configDirectory(config.path),
  );
  // A single unknown option must not discard the rest of the project's policy.
  return {
    ...DEFAULT_COMPILER_OPTIONS,
    ...converted.options,
    noEmit: true,
    plugins: [],
  };
}
