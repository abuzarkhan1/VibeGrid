// FILE: localServers.ts
// Purpose: Tauri wrappers for the local dev-server scanner in the Rust shell.
// Layer: Platform bridge

import { invoke } from "@tauri-apps/api/core";

export type LocalServerCandidate = {
  pid: number;
  ppid?: number;
  command: string;
  args: string;
  lineageCommand: string;
  cwd?: string;
  ports: number[];
  addresses: string[];
};

export type LocalServerStopResult = {
  terminated: boolean;
  alive: boolean;
};

export function listLocalServers(): Promise<LocalServerCandidate[]> {
  return invoke<LocalServerCandidate[]>("local_servers_list");
}

export function stopLocalServer(
  pid: number,
  port: number,
): Promise<LocalServerStopResult> {
  return invoke<LocalServerStopResult>("local_servers_stop", { pid, port });
}
