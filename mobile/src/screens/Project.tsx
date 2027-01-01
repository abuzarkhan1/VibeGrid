import {
  Filter,
  Folder,
  GitCommitHorizontal,
  Globe,
  GitBranch,
  MessageSquarePlus,
  SquareTerminal,
  Users,
  Workflow,
} from "lucide-react-native"
import { useMemo, useState } from "react"
import { View } from "react-native"
import { useStore } from "zustand"
import { query } from "../api/client"
import { keys } from "../api/connection"
import type { Session } from "../api/generated/contract"
import { useBootstrap, useGrant, useRead, useSession } from "../app/context"
import { ChangeList } from "../features/git/ChangeList"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { type Filters, filterCount, filtered, NO_FILTERS } from "../features/home/group"
import { SessionMenu } from "../features/home/SessionMenu"
import { SessionRow } from "../features/home/SessionRow"
import { Segments } from "../features/home/Tabs"
import { useRefresh } from "../features/home/useRefresh"
import { useSessions } from "../features/home/useSessions"
import { useNav, useParams } from "../navigation/routes"
import { unread } from "../state/seen"
import { Loaded } from "../app/Loaded"
import {
  Badge,
  Banner,
  Button,
  Choice,
  Empty,
  IconButton,
  Row,
  Screen,
  Section,
  Sheet,
  ToggleRow,
} from "../ui"

export function Project() {
  const { projectId, tab: first } = useParams<"Project">()
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const project = bootstrap?.projects.find(item => item.id === projectId)
  const [tab, setTab] = useState(first ?? "sessions")
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [draft, setDraft] = useState<Filters | null>(null)
  const [menu, setMenu] = useState<Session | null>(null)
  const seen = useStore(session.seen.store)
  const list = useSessions(projectId)
  const { refreshing, onRefresh } = useRefresh()
  const chat = useGrant(projectId, "chat")
  const git = useGrant(projectId, "gitWrite")
  const shell = useGrant(projectId, "shell")
  const preview = useGrant(projectId, "preview")
  const worktrees = useRead(
    "Worktrees",
    keys.project(session.host.hostId, projectId, "worktrees"),
    query("/worktrees", { project: projectId }),
  )
  const fresh = useMemo(() => {
    const live = new Map(bootstrap?.sessions.map(item => [item.id, item]))
    return list.sessions.map(item => live.get(item.id) ?? item)
  }, [bootstrap, list.sessions])
  const shown = filtered(fresh, filters, item => unread(seen, item))
  const providers = [...new Map(fresh.map(item => [item.provider, item.providerLabel]))]
  const count = filterCount(filters)
  const missing = worktrees.data?.worktrees.filter(item => item.missing) ?? []

  return (
    <View style={{ flex: 1 }}>
      <Screen
        title={project?.name ?? "Project"}
        subtitle={project?.branch}
        testID="Screen.08"
        onBack={() => nav.goBack()}
        banner={
          <>
            <ConnectionStrip />
            <Segments
              label="Project"
              value={tab}
              onChange={setTab}
              options={[
                { value: "sessions", label: "Chats" },
                { value: "changes", label: "Changes" },
              ]}
            />
          </>
        }
        trailing={
          tab === "sessions" ? (
            <IconButton
              icon={Filter}
              label={count ? `Filters, ${count} on` : "Filters"}
              selected={count > 0}
              badge={count ? <Badge count={count} label="filters on" /> : undefined}
              onPress={() => setDraft(filters)}
            />
          ) : undefined
        }
        onRefresh={() => {
          onRefresh()
          void list.refetch()
        }}
        refreshing={refreshing}
        footer={
          chat ? (
            <Button
              label="New chat"
              icon={MessageSquarePlus}
              kind="primary"
              onPress={() => nav.navigate("NewChat", { projectId })}
            />
          ) : undefined
        }
      >
        {missing.length ? (
          <Banner
            tone="attention"
            title={`The folder for ${missing.map(item => item.name).join(", ")} is missing`}
            detail="Fix that worktree on your computer."
          />
        ) : null}
        {tab === "changes" ? (
          <>
            <ChangeList projectId={projectId} />
            {git ? (
              <Section>
                <Row
                  icon={GitCommitHorizontal}
                  plate="lime"
                  title="Stage, commit and push"
                  chevron
                  onPress={() => nav.navigate("GitReview", { projectId })}
                />
              </Section>
            ) : null}
          </>
        ) : (
          <>
            <Loaded query={list}>
              {() => (
                <>
                  {shown.map(item => (
                    <SessionRow
                      key={item.id}
                      session={item}
                      unread={unread(seen, item)}
                      onPress={() => nav.navigate("Thread", { projectId, sessionId: item.id })}
                      onLongPress={() => setMenu(item)}
                      testID={`Project.session.${item.id}`}
                    />
                  ))}
                  {!fresh.length ? (
                    <Empty
                      icon={MessageSquarePlus}
                      title="No chats yet"
                      action={chat ? "Start one" : undefined}
                      onAction={() => nav.navigate("NewChat", { projectId })}
                    />
                  ) : !shown.length ? (
                    <Empty
                      title="No chat matches"
                      action="Reset filters"
                      onAction={() => setFilters(NO_FILTERS)}
                    />
                  ) : null}
                  {list.hasNextPage ? (
                    <Button
                      label="Show older chats"
                      kind="ghost"
                      busy={list.isFetchingNextPage}
                      onPress={() => void list.fetchNextPage()}
                    />
                  ) : null}
                </>
              )}
            </Loaded>
            <Section title="Tools">
              <Row
                icon={Folder}
                plate="blue"
                title="Files"
                chevron
                onPress={() => nav.navigate("Files", { projectId })}
              />
              {shell ? (
                <Row
                  icon={SquareTerminal}
                  plate="violet"
                  title="Terminal"
                  chevron
                  onPress={() => nav.navigate("Terminal", { projectId })}
                />
              ) : null}
              {preview ? (
                <Row
                  icon={Globe}
                  plate="lime"
                  title="Preview"
                  chevron
                  onPress={() => nav.navigate("Preview", { projectId })}
                />
              ) : null}
              <Row
                icon={Users}
                plate="peach"
                title="Crew"
                chevron
                onPress={() => nav.navigate("Crew", { projectId })}
              />
              <Row
                icon={Workflow}
                plate="violet"
                title="Automations"
                chevron
                onPress={() => nav.navigate("Automations", { projectId })}
              />
            </Section>
            {worktrees.data && worktrees.data.worktrees.length > 1 ? (
              <Section title="Worktrees">
                {worktrees.data.worktrees.map(item => (
                  <Row
                    key={item.id}
                    icon={GitBranch}
                    title={item.name}
                    detail={[
                      item.branch,
                      item.main ? "Main folder" : null,
                      item.missing ? "Folder missing" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                ))}
              </Section>
            ) : null}
          </>
        )}
      </Screen>
      <Sheet
        open={!!draft}
        onClose={() => setDraft(null)}
        title="Filters"
        footer={
          <>
            <Button
              label="Apply"
              kind="primary"
              onPress={() => {
                if (draft) setFilters(draft)
                setDraft(null)
              }}
            />
            <Button
              label="Reset"
              kind="ghost"
              onPress={() => {
                setFilters(NO_FILTERS)
                setDraft(null)
              }}
            />
          </>
        }
      >
        {draft ? (
          <>
            <Section title="Status">
              <Choice
                label="Status"
                value={draft.status}
                onChange={status => setDraft({ ...draft, status })}
                options={[
                  { value: "all", label: "All" },
                  { value: "active", label: "Working or waiting" },
                  { value: "completed", label: "Finished" },
                  { value: "failed", label: "Failed" },
                ]}
              />
            </Section>
            <Section title="Agent">
              <Choice
                label="Agent"
                value={draft.provider}
                onChange={provider => setDraft({ ...draft, provider })}
                options={[
                  { value: "", label: "Any" },
                  ...providers.map(([value, label]) => ({ value, label })),
                ]}
              />
            </Section>
            <Section>
              <ToggleRow
                title="Only unread"
                value={draft.unread}
                onChange={on => setDraft({ ...draft, unread: on })}
              />
            </Section>
          </>
        ) : null}
      </Sheet>
      <SessionMenu session={menu} onClose={() => setMenu(null)} />
    </View>
  )
}
