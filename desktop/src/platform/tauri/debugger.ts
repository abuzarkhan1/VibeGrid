// FILE: debugger.ts
// Purpose: Tauri wrappers for the Node.js debug adapter sessions in the Rust
//          shell (launch/attach, DAP actions, poll snapshots).
// Layer: Platform bridge

import { invoke } from "@tauri-apps/api/core";

export type DebugBreakpoint = {
  relativePath: string;
  line: number;
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
};

export type DebugStartInput = {
  cwd: string;
  request: "launch" | "attach";
  program: string;
  args: string[];
  port: number;
  stopOnEntry: boolean;
  breakpoints: DebugBreakpoint[];
};

export type DebugStartResult = {
  sessionId: string;
};

export type DebugVariable = {
  name: string;
  value: string;
  type?: string;
  variablesReference: number;
  evaluateName?: string;
};

export type DebugFrame = {
  id: number;
  name: string;
  line: number;
  column: number;
  sourceName: string;
  relativePath?: string;
};

export type DebugActionResult = {
  threads?: { id: number; name: string }[];
  frames?: DebugFrame[];
  scopes?: { name: string; variablesReference: number; expensive: boolean }[];
  variables?: DebugVariable[];
  evaluation?: DebugVariable;
  breakpoints?: { verified: boolean; line: number; message: string }[];
};

export type DebugEventKind =
  | "stopped"
  | "continued"
  | "output"
  | "terminated"
  | "exited"
  | "error"
  | "thread"
  | "breakpoint"
  | "ready";

export type DebugEvent = {
  id: number;
  connectionId: string;
  event: DebugEventKind;
  text: string;
  threadId?: number;
  exitCode?: number;
};

export type DebugConnectionInfo = {
  id: string;
  name: string;
  ready: boolean;
};

export type DebugSnapshot = {
  sessionId: string;
  sequence: number;
  terminated: boolean;
  connections: DebugConnectionInfo[];
  events: DebugEvent[];
};

export type DebugAction = {
  sessionId: string;
  connectionId?: string;
  action:
    | "continue"
    | "pause"
    | "next"
    | "stepIn"
    | "stepOut"
    | "threads"
    | "stackTrace"
    | "scopes"
    | "variables"
    | "evaluate"
    | "setBreakpoints"
    | "disconnect";
  threadId?: number;
  frameId?: number;
  variablesReference?: number;
  expression?: string;
  context?: "watch" | "repl" | "hover";
  relativePath?: string;
  breakpoints?: DebugBreakpoint[];
};

export function debugStart(input: DebugStartInput): Promise<DebugStartResult> {
  return invoke<DebugStartResult>("debug_start", { input });
}

export function debugAction(input: DebugAction): Promise<DebugActionResult> {
  return invoke<DebugActionResult>("debug_action", { input });
}

export function debugPoll(
  sessionId: string,
  after: number,
): Promise<DebugSnapshot> {
  return invoke<DebugSnapshot>("debug_poll", { sessionId, after });
}
