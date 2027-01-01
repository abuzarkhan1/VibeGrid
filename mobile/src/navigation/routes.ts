import type { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { type RouteProp, useNavigation, useRoute } from "@react-navigation/native"

type Scoped = { projectId: string }
type InSession = Scoped & { sessionId: string }

export type Routes = {
  HomeTab: undefined
  ProjectsTab: undefined
  InboxTab: undefined
  SettingsTab: undefined
  HomeRoot: undefined
  ProjectsRoot: undefined
  InboxRoot: { decisionId?: string } | undefined
  SettingsRoot: undefined
  Welcome: undefined
  Network: undefined
  Scan: undefined
  ManualPair: undefined
  PairStatus: undefined
  Project: Scoped & { tab?: "sessions" | "changes" }
  Thread: InSession & { blockId?: string }
  Changes: Scoped & { sessionId?: string }
  Diff: Scoped & { fileId: string; staged?: boolean }
  NewChat: { projectId?: string } | undefined
  Connection: undefined
  Search: { projectId?: string } | undefined
  Files: Scoped & { folderId?: string; sessionId?: string; mention?: string }
  Reader: Scoped & { fileId: string; line?: number }
  Editor: Scoped & { fileId: string }
  Alerts: undefined
  GitReview: Scoped
  Terminal: Scoped
  Preview: Scoped
  Computers: undefined
  AgentActivity: undefined
  ProviderSettings: { projectId?: string } | undefined
  UsageQuota: undefined
  Crew: { projectId?: string } | undefined
  Subagent: { memberId: string }
  Tasks: undefined
  AttachmentPreview: { uploadId: string }
  ImageViewer: Scoped & { resourceId: string; sessionId: string; blockId: string }
  ArtifactViewer: InSession & { blockId: string; resourceId?: string }
  SessionDetails: InSession
  Archived: { projectId?: string } | undefined
  Bookmarks: undefined
  Appearance: undefined
  ThemeEditor: { themeId?: string } | undefined
  Accessibility: undefined
  SecurityPrivacy: undefined
  DeviceHistory: undefined
  StorageCache: undefined
  Troubleshoot: undefined
  Automations: { projectId?: string } | undefined
  Updates: undefined
  HelpSupport: undefined
  AboutLicenses: undefined
  WhatsNew: undefined
  ShareDraft: undefined
}

export type RouteName = keyof Routes
export const useNav = () => useNavigation<NativeStackNavigationProp<Routes>>()
export const useParams = <Name extends RouteName>() =>
  useRoute<RouteProp<Routes, Name>>().params as Routes[Name]

export const TABS = ["HomeTab", "ProjectsTab", "InboxTab", "SettingsTab"] as const
export type TabName = (typeof TABS)[number]
export const ROOTS = {
  HomeTab: "HomeRoot",
  ProjectsTab: "ProjectsRoot",
  InboxTab: "InboxRoot",
  SettingsTab: "SettingsRoot",
} as const

type Navigate = (name: string, params?: object) => void

export function openTab(nav: { navigate: unknown }, tab: TabName, params?: object) {
  const go = nav.navigate as Navigate
  go(tab, { screen: ROOTS[tab], params, pop: true })
}

export const FULL: ReadonlySet<string> = new Set<RouteName>([
  "Thread",
  "NewChat",
  "Editor",
  "Terminal",
  "Preview",
  "ImageViewer",
  "Diff",
  "Reader",
  "ThemeEditor",
])

export const VIEW_IDS: Partial<Record<RouteName, string>> = {
  Welcome: "01",
  Network: "02",
  Scan: "03",
  ManualPair: "04",
  PairStatus: "05",
  HomeRoot: "06",
  ProjectsRoot: "07",
  Project: "08",
  Thread: "09",
  InboxRoot: "10",
  Changes: "11",
  Diff: "12",
  NewChat: "13",
  Connection: "14",
  SettingsRoot: "15",
  Search: "16",
  Files: "17",
  Reader: "18",
  Editor: "19",
  Alerts: "20",
  GitReview: "21",
  Terminal: "22",
  Preview: "23",
  Computers: "24",
  AgentActivity: "27",
  ProviderSettings: "28",
  UsageQuota: "29",
  Crew: "30",
  Subagent: "31",
  Tasks: "32",
  AttachmentPreview: "33",
  ImageViewer: "34",
  ArtifactViewer: "35",
  SessionDetails: "36",
  Archived: "37",
  Bookmarks: "38",
  Appearance: "39",
  ThemeEditor: "40",
  Accessibility: "41",
  SecurityPrivacy: "42",
  DeviceHistory: "43",
  StorageCache: "44",
  Troubleshoot: "45",
  Automations: "46",
  Updates: "47",
  HelpSupport: "48",
  AboutLicenses: "49",
  WhatsNew: "50",
}
