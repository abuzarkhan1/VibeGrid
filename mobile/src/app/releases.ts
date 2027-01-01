import type { RouteName } from "../navigation/routes"

export type Release = {
  version: string
  minimumDesktop: string
  points: { text: string; screen?: RouteName }[]
}

export const RELEASES: Release[] = [
  {
    version: "0.1.0",
    minimumDesktop: "0.22.0",
    points: [
      {
        text: "Keep your chats going",
        screen: "HomeTab",
      },
      {
        text: "Answer agents’ requests",
        screen: "InboxTab",
      },
      { text: "Review, stage and commit changes" },
      {
        text: "Follow every agent and task",
        screen: "AgentActivity",
      },
      { text: "Get alerts while connected", screen: "Alerts" },
      {
        text: "Pick a theme, or copy your computer’s",
        screen: "Appearance",
      },
    ],
  },
]

export const releaseFor = (version: string) =>
  RELEASES.find(item => item.version === version.replace(/-.*$/, "")) ?? null

export const shouldIntroduce = (
  version: string,
  seen: string | null,
  state: { paired: boolean; pending: number },
) => !!releaseFor(version) && seen !== null && seen !== version && state.paired && state.pending === 0
