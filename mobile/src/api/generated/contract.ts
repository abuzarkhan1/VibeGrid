export type Action = {
  id: string
  epoch: string
  expectedRevision: string
  op: Operation
}

export type Operation = {
  kind: "create"
  projectId: string
  provider: string
  model: string
  prompt: string
  effort?: string
  resourceIds?: string[]
  contextIds?: string[]
  skillIds?: string[]
} | {
  kind: "send"
  projectId: string
  sessionId: string
  text: string
  resourceIds?: string[]
  replyBlockId?: string
  contextIds?: string[]
  skillIds?: string[]
} | {
  kind: "stop"
  projectId: string
  sessionId: string
  runId: string
} | {
  kind: "decide"
  projectId: string
  sessionId: string
  decisionId: string
  runId: string
  answer: "once" | "deny"
} | {
  kind: "answer"
  projectId: string
  sessionId: string
  questionId: string
  runId: string
  values: string[]
} | {
  kind: "save"
  projectId: string
  fileId: string
  text: string
} | {
  kind: "stage"
  projectId: string
  fileIds: string[]
} | {
  kind: "unstage"
  projectId: string
  fileIds: string[]
} | {
  kind: "commit"
  projectId: string
  message: string
  indexId: string
} | {
  kind: "push"
  projectId: string
  upstreamId: string
  head: string
} | {
  kind: "openShell"
  projectId: string
  leaseId: string
} | {
  kind: "closeShell"
  projectId: string
  leaseId: string
} | {
  kind: "steer"
  projectId: string
  sessionId: string
  runId: string
  text: string
} | {
  kind: "queueEdit"
  projectId: string
  sessionId: string
  messageId: string
  text: string
} | {
  kind: "queueMove"
  projectId: string
  sessionId: string
  messageId: string
  toIndex: number
} | {
  kind: "queueCancel"
  projectId: string
  sessionId: string
  messageId: string
} | {
  kind: "queueResume"
  projectId: string
  sessionId: string
} | {
  kind: "fork"
  projectId: string
  sessionId: string
  blockId: string
  title?: string
} | {
  kind: "regenerate"
  projectId: string
  sessionId: string
  blockId: string
} | {
  kind: "compact"
  projectId: string
  sessionId: string
} | {
  kind: "rename"
  projectId: string
  sessionId: string
  title: string
} | {
  kind: "pin"
  projectId: string
  sessionId: string
  pinned: boolean
} | {
  kind: "archive"
  projectId: string
  sessionId: string
} | {
  kind: "restoreSession"
  projectId: string
  sessionId: string
} | {
  kind: "deleteSession"
  projectId: string
  sessionId: string
  confirmTitle: string
} | {
  kind: "updateGoal"
  projectId: string
  sessionId: string
  goalAction: "set" | "pause" | "resume" | "clear"
  goal?: string
} | {
  kind: "createCheckpoint"
  projectId: string
  sessionId: string
} | {
  kind: "restoreCheckpoint"
  projectId: string
  sessionId: string
  checkpointId: string
} | {
  kind: "createWorktree"
  projectId: string
  name: string
} | {
  kind: "delegate"
  projectId: string
  teammateId: string
  task: string
}

export type Bootstrap = {
  protocol: {
    major: 1
    minor: number
  }
  hostId: string
  hostName: string
  desktopVersion: string
  epoch: string
  ownerReady: boolean
  grants: Array<{
    projectId: string
    capabilities: Capability[]
  }>
  features: string[]
  projects: Project[]
  sessions: Session[]
  nextCursor?: string
  pending: Pending[]
  leases: Array<{
    id: string
    projectId: string
    expiresAt: number
  }>
  cursor: string
}

export type Capability = "view" | "chat" | "decide" | "edit" | "gitWrite" | "shell" | "preview" | "attach" | "manage" | "restore" | "delegate" | "export" | "usage"

export type Session = {
  id: string
  projectId: string
  title: string
  provider: string
  providerLabel: string
  model: string
  status: "idle" | "running" | "waiting" | "stopped" | "failed" | "completed"
  runId?: string
  revision: string
  turnRevision: string
  updatedAt: number
  startedAt?: number
  live: boolean
  pinned: boolean
  archived: boolean
  parentId?: string
  branch?: string
  lastTool?: string
  goal?: string
  canSteer?: boolean
}

export type Pending = {
  id: string
  kind: "approval" | "question"
  projectId: string
  sessionId: string
  runId: string
  title: string
  detail: string
  paths: string[]
  category: string
  decidable: boolean
  reason?: string
  createdAt: number
  questions?: Question[]
}

export type Question = {
  id: string
  prompt: string
  multi: boolean
  allowCustom: boolean
  options: Array<{
    id: string
    label: string
    description?: string
  }>
}

export type Project = {
  id: string
  name: string
  branch?: string
  pinned: boolean
  running: number
  waiting: number
  revision: string
}

export type Block = {
  id: string
  role: "user" | "assistant" | "tool" | "approval" | "reasoning" | "plan" | "tasks" | "notice" | "image"
  text: string
  revision: string
  at?: number
  streaming?: boolean
  truncated?: boolean
  error?: boolean
  tool?: {
    title: string
    kind: string
    status: "pending" | "running" | "done" | "failed" | "cancelled"
    detail?: string
    paths?: string[]
    truncated?: boolean
  }
  attachments?: Array<{
    id: string
    name: string
    mimeType: string
    size: number
  }>
  turn?: {
    provider?: string
    model?: string
    durationMs?: number
    inputTokens?: number
    outputTokens?: number
    cachedTokens?: number
    costUsd?: number
  }
}

export type SessionList = {
  sessions: Session[]
  nextCursor?: string
}

export type SessionPage = {
  session: Session
  blocks: Block[]
  nextCursor?: string
  queue: Array<{
    id: string
    text: string
  }>
  queuePaused: boolean
  context?: {
    used: number
    limit?: number
  }
}

export type Failure = {
  code: string
  requestId: string
  retryAfterMs?: number
}

export type Health = {
  protocol: {
    min: number
    max: number
  }
  available: boolean
}

export type Capabilities = {
  version: string
  projectId: string
  providers: Array<{
    id: string
    label: string
    ready: boolean
    reason?: string
    operations: string[]
    models: Array<{
      id: string
      name: string
      efforts: string[]
    }>
  }>
  operations: string[]
  limits: {
    attachments: number
    fileBytes: number
    turnBytes: number
  }
}

export type ChangePage = {
  changes: Change[]
  cursor: string
}

export type Change = {
  id: string
  epoch: string
  projectId: string
  sessionId?: string
  revision: string
  kind: "summary" | "block" | "pending" | "resolved" | "finished" | "invalidate"
}

export type File = {
  id: string
  name: string
  path: string
  kind: "file" | "folder" | "link"
  size?: number
}

export type ChangesList = {
  scope: "workingTree"
  branch?: string
  head?: string
  indexId?: string
  upstreamId?: string
  upstream?: string
  ahead?: number
  behind?: number
  revision: string
  files: Array<{
    fileId: string
    path: string
    status: "added" | "deleted" | "untracked" | "modified"
    additions: number
    deletions: number
    staged: boolean
    unstaged: boolean
  }>
  truncated: boolean
}

export type Diff = {
  fileId: string
  path: string
  status: string
  revision: string
  binary: boolean
  truncated: boolean
  hunks: Array<{
    header: string
    lines: Array<{
      kind: "context" | "add" | "del"
      text: string
      old?: number
      new?: number
    }>
  }>
}

export type FileList = {
  folderId: string
  path: string
  entries: File[]
  truncated: boolean
}

export type FileText = {
  fileId: string
  path: string
  size: number
  binary: boolean
  truncated: boolean
  editable: boolean
  revision: string
  text: string
  eol: "lf" | "crlf"
}

export type SearchResult = {
  hits: Array<{
    kind: "session" | "file" | "content"
    projectId: string
    id: string
    title: string
    snippet?: string
    line?: number
  }>
  nextPage?: number
}

export type TerminalOutput = {
  data: string
  cursor: string
  gap: boolean
  closed: boolean
  expiresAt?: number
}

export type SearchRequest = {
  projectIds: string[]
  scope: "sessions" | "files" | "content"
  query: string
  page?: number
}

export type TerminalInput = {
  leaseId: string
  sequence: number
  data: string
  cols?: number
  rows?: number
}

export type OpenUpload = {
  projectId: string
  name: string
  mimeType: string
  size: number
}

export type UploadSlot = {
  uploadId: string
  partSize: number
  parts: number
  expiresAt: number
}

export type UploadPart = {
  received: number[]
}

export type FinishUpload = {
  sha256: string
}

export type Resource = {
  resourceId: string
  name: string
  mimeType: string
  size: number
}

export type PairStart = {
  inviteId?: string
  secret?: string
  code?: string
  publicJwk: {
    kty: "EC"
    crv: "P-256"
    x: string
    y: string
  }
  label: string
  protocol: number
}

export type PairStarted = {
  pendingId: string
  pollSecret: string
  nonce: string
  words: string[]
  expiresAt: number
  hostId: string
  hostName: string
}

export type PairPoll = {
  pendingId: string
  pollSecret: string
}

export type PairStatus = {
  state: "pending" | "denied" | "cancelled" | "approved" | "expired"
  deviceId?: string
}

export type Challenge = {
  deviceId: string
}

export type Challenged = {
  nonce: string
  audience: string
  hostId: string
  expiresInMs: number
}

export type Prove = {
  deviceId: string
  nonce: string
  signature: string
}

export type Token = {
  token: string
  expiresInMs: number
}

export type Receipt = {
  id: string
  state: "accepted" | "applied" | "rejected" | "unknown"
  sessionId?: string
  runId?: string
  code?: string
  resultId?: string
}

export type Activity = {
  events: Array<{
    id: string
    projectId: string
    sessionId: string
    title: string
    tool?: string
    status: string
    at: number
    count?: number
  }>
}

export type Crew = {
  members: Array<{
    id: string
    name: string
    role: string
    status: string
    tasks: number
    sessionId?: string
    kind: "bot" | "teammate" | "subagent"
    parentId?: string
    model?: string
    projectIds: string[]
  }>
}

export type Tasks = {
  tasks: Array<{
    id: string
    title: string
    status: "pending" | "active" | "paused" | "stopping" | "completed" | "failed"
    projectId: string
    sessionId?: string
    owner?: string
    dependsOn?: string[]
    at?: number
  }>
}

export type Usage = {
  observedAt: number
  timezone: string
  complete: boolean
  providers: Array<{
    id: string
    label: string
    projectId?: string
    inputTokens?: number | null
    outputTokens?: number | null
    cachedTokens?: number | null
    costUsd?: number | null
    source: "reported" | "estimate" | "unavailable"
  }>
  quotas: Array<{
    provider: string
    label: string
    usedPercent?: number | null
    resetsAt?: number | null
  }>
}

export type Skills = {
  skills: Array<{
    id: string
    name: string
    purpose: string
    access?: string
  }>
  servers: Array<{
    name: string
    status: string
    tools: number | null
  }>
}

export type Checkpoints = {
  checkpoints: Array<{
    id: string
    at: number
    files: number
    excluded?: string
    revision?: string
    restorable: boolean
  }>
}

export type Automations = {
  automations: Array<{
    id: string
    name: string
    schedule: string
    timezone: string
    nextRunAt?: number | null
    enabled: boolean
    projectId: string
    runs: Array<{
      id: string
      status: string
      at: number
      sessionId?: string
    }>
  }>
  observedAt: number
}

export type Worktrees = {
  worktrees: Array<{
    id: string
    branch: string
    name: string
    main: boolean
    missing: boolean
  }>
}

export type ThemePalette = {
  version: 1
  name: string
  dark: boolean
  colors: Record<string, string>
}

export type History = {
  events: Array<{
    at: number
    operation: string
    result: string
    projectId?: string
  }>
}

export type Goals = {
  goal: null | {
    text: string
    state: "paused" | "active" | "achieved" | "blocked"
    startedAt?: number
    updatedAt?: number
  }
}

export type Previews = {
  previews: Array<{
    id: string
    origin: string
  }>
}

export type Transcript = {
  title: string
  text: string
}

export const OPERATIONS = [
  "create",
  "send",
  "stop",
  "decide",
  "answer",
  "save",
  "stage",
  "unstage",
  "commit",
  "push",
  "openShell",
  "closeShell",
  "steer",
  "queueEdit",
  "queueMove",
  "queueCancel",
  "queueResume",
  "fork",
  "regenerate",
  "compact",
  "rename",
  "pin",
  "archive",
  "restoreSession",
  "deleteSession",
  "updateGoal",
  "createCheckpoint",
  "restoreCheckpoint",
  "createWorktree",
  "delegate"
] as const

export type OperationKind = (typeof OPERATIONS)[number]

export const CAPABILITIES = [
  "view",
  "chat",
  "decide",
  "edit",
  "gitWrite",
  "shell",
  "preview",
  "attach",
  "manage",
  "restore",
  "delegate",
  "export",
  "usage"
] as const

export type Contracts = {
  Action: Action
  Activity: Activity
  Automations: Automations
  Block: Block
  Bootstrap: Bootstrap
  Capabilities: Capabilities
  Capability: Capability
  Challenge: Challenge
  Challenged: Challenged
  Change: Change
  ChangePage: ChangePage
  ChangesList: ChangesList
  Checkpoints: Checkpoints
  Crew: Crew
  Diff: Diff
  Failure: Failure
  File: File
  FileList: FileList
  FileText: FileText
  FinishUpload: FinishUpload
  Goals: Goals
  Health: Health
  History: History
  OpenUpload: OpenUpload
  Operation: Operation
  PairPoll: PairPoll
  PairStart: PairStart
  PairStarted: PairStarted
  PairStatus: PairStatus
  Pending: Pending
  Previews: Previews
  Project: Project
  Prove: Prove
  Question: Question
  Receipt: Receipt
  Resource: Resource
  SearchRequest: SearchRequest
  SearchResult: SearchResult
  Session: Session
  SessionList: SessionList
  SessionPage: SessionPage
  Skills: Skills
  Tasks: Tasks
  TerminalInput: TerminalInput
  TerminalOutput: TerminalOutput
  ThemePalette: ThemePalette
  Token: Token
  Transcript: Transcript
  UploadPart: UploadPart
  UploadSlot: UploadSlot
  Usage: Usage
  Worktrees: Worktrees
}
