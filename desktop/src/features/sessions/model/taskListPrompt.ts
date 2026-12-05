// FILE: taskListPrompt.ts
// Purpose: The invisible directive that makes every provider keep a task list
//          for multi-step work. It names no provider's tool: the model knows
//          its own toolset, and a provider with no todo tool follows the
//          Markdown-checklist route, which the strip parses without any
//          per-provider registration.
// Layer: Sessions model (prompt text)

export function taskListPrompt(): string {
  return `<vibegrid_tasks>
Before you start a request that needs more than one step, publish your plan as a task list: call your todo/task-list tool if you have one, otherwise write a Markdown checklist in your reply with one \`- [ ]\` line per step. Keep it current while you work: exactly one step in progress (mark it \`[~]\` in a checklist), mark each step \`[x]\` as soon as it is done, and add any step you discover. Skip the list for a single-step question or a trivial edit.
</vibegrid_tasks>`;
}