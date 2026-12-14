import { invoke } from "@tauri-apps/api/core";
import {
  parseHookConfig,
  serializeHookConfig,
  type HookConfigParseResult,
} from "./hookConfig";
import type {
  HookCommandRequest,
  HookCommandResult,
  HookConfigFile,
} from "./types";

/** Injectable bridge to the native hook config store and command runner. */
export type HookBackend = {
  loadWorkspaceConfig(cwd: string): Promise<string | null>;
  saveWorkspaceConfig(cwd: string, config: string): Promise<void>;
  run(request: HookCommandRequest): Promise<HookCommandResult>;
};

export const tauriHookBackend: HookBackend = {
  loadWorkspaceConfig: (cwd) =>
    invoke<string | null>("hooks_config_load", { cwd }),
  saveWorkspaceConfig: (cwd, config) =>
    invoke<void>("hooks_config_save", { cwd, config }),
  run: (request) => invoke<HookCommandResult>("hooks_run", { request }),
};

export async function loadWorkspaceHooks(
  cwd: string,
  backend: HookBackend = tauriHookBackend,
): Promise<HookConfigParseResult> {
  try {
    const raw = await backend.loadWorkspaceConfig(cwd);
    if (raw == null) return { config: { version: 1, hooks: [] }, issues: [] };
    return parseHookConfig(raw);
  } catch (error) {
    return {
      config: { version: 1, hooks: [] },
      issues: [
        `Could not load ${".vibegrid/hooks.json"}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ],
    };
  }
}

export async function saveWorkspaceHooks(
  cwd: string,
  config: HookConfigFile,
  backend: HookBackend = tauriHookBackend,
): Promise<void> {
  await backend.saveWorkspaceConfig(cwd, serializeHookConfig(config));
}
