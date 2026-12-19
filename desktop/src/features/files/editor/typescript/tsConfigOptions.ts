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
  return {
    ...DEFAULT_COMPILER_OPTIONS,
    ...converted.options,
    noEmit: true,
    plugins: [],
  };
}
