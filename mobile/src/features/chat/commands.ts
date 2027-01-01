export type Command = { name: string; needs: string; detail: string; available: boolean }

const COMMANDS: { name: string; needs: string; detail: string; idle?: boolean; running?: boolean }[] = [
  { name: "compact", needs: "compact", detail: "Shorten the context on your computer", idle: true },
  { name: "stop", needs: "stop", detail: "Ask the agent to stop", running: true },
  { name: "fork", needs: "fork", detail: "Start a branch from the last message" },
  { name: "goal", needs: "updateGoal", detail: "Set or change the goal of this chat" },
  { name: "rename", needs: "rename", detail: "Rename this chat" },
]

export function commandsFor(text: string, operations: string[], running: boolean): Command[] {
  const match = /^\/([a-z]*)$/i.exec(text.trim())
  if (!match) return []
  const typed = (match[1] ?? "").toLowerCase()
  return COMMANDS.filter(item => item.name.startsWith(typed) && operations.includes(item.needs)).map(
    ({ name, needs, detail, idle, running: live }) => ({
      name,
      needs,
      detail,
      available: !(idle && running) && !(live && !running),
    }),
  )
}

export const mentionTyped = (before: string, after: string) =>
  after.length === before.length + 1 && /(^|\s)@$/.test(after)
