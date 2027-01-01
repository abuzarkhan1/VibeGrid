import { CloudOff, Folder, MessageSquare, SearchX } from "lucide-react-native"
import Animated, { useSharedValue } from "react-native-reanimated"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native"
import { useStore } from "zustand"
import type { Session } from "../api/generated/contract"
import { useBootstrap, usePorts, useSession, useStatus, useWritable } from "../app/context"
import { useSlow } from "../app/Loaded"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { Fab } from "../features/home/Fab"
import { ALL, FilterSheet } from "../features/home/FilterSheet"
import { filterCount, filtered, home, type Thread } from "../features/home/group"
import { HomeBar } from "../features/home/HomeBar"
import { HostSheet } from "../features/home/HostSheet"
import { SessionMenu, useArchive } from "../features/home/SessionMenu"
import { HomeRow, type RowHandlers } from "../features/home/HomeRow"
import { UpdateStrip } from "../features/home/UpdateStrip"
import { useRefresh } from "../features/home/useRefresh"
import { useNav } from "../navigation/routes"
import { holds, holdsAnywhere } from "../security/grants"
import { unread } from "../state/seen"
import { Banner, Button, Empty, shuffle, size, Skeleton, Sky, space, Trail, Turn, Txt, useLook } from "../ui"

const ENDED = new Set<string>(["revoked", "identity_changed", "update_required", "disabled"])

type Line = { key: string; thread?: Thread; slim?: boolean }

const keyOf = (line: Line) => line.key

function Shelf({
  open,
  count,
  onToggle,
}: {
  open: boolean
  count: number
  onToggle: (open: boolean) => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`Settled, ${count}`}
      onPress={() => onToggle(!open)}
      style={styles.shelf}
    >
      <Txt as="meta" medium tone="muted">
        Settled
      </Txt>
      <Txt as="meta" tone="muted">
        {count}
      </Txt>
      <Turn open={open} size={14} />
    </Pressable>
  )
}

export function Home() {
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const status = useStatus()
  const writable = useWritable()
  const archive = useArchive()
  const { theme, reduced } = useLook()
  const { clock } = usePorts()
  const seen = useStore(session.seen.store)
  const { refreshing, onRefresh } = useRefresh()
  const [picking, setPicking] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [searching, setSearching] = useState(false)
  const [text, setText] = useState("")
  const [filters, setFilters] = useState(ALL)
  const [older, setOlder] = useState(true)
  const [menu, setMenu] = useState<Session | null>(null)
  const [wide, setWide] = useState(true)
  const last = useRef(0)
  const depth = useSharedValue(0)
  const slow = useSlow(!bootstrap)
  const entering = useRef(true)
  const arriving = useCallback(() => entering.current, [])
  const loaded = !!bootstrap
  useEffect(() => {
    if (!loaded) return
    const timer = setTimeout(() => {
      entering.current = false
    }, 600)
    return () => clearTimeout(timer)
  }, [loaded])
  const names = useMemo(() => new Map(bootstrap?.projects.map(item => [item.id, item.name])), [bootstrap])
  const shelves = useMemo(
    () => (bootstrap ? home(bootstrap, clock.now(), item => unread(seen, item)) : null),
    [bootstrap, clock, seen],
  )
  const wanted = text.trim().toLowerCase()
  const narrowed = !!filterCount(filters) || !!filters.projectId
  const lines = useMemo<Line[]>(() => {
    if (!shelves) return []
    const pass = (list: Thread[]) => {
      if (!wanted && !narrowed) return list
      const kept = new Set(
        filtered(
          list.map(item => item.session),
          filters,
          item => unread(seen, item),
        )
          .filter(
            item =>
              (!filters.projectId || item.projectId === filters.projectId) &&
              [item.title, item.branch, names.get(item.projectId)].some(part =>
                part?.toLowerCase().includes(wanted),
              ),
          )
          .map(item => item.id),
      )
      return list.filter(item => kept.has(item.session.id))
    }
    const settled = pass(shelves.settled)
    return [
      ...pass(shelves.active).map(thread => ({ key: thread.session.id, thread })),
      ...(settled.length ? [{ key: "settled" }] : []),
      ...(older || wanted ? settled.map(thread => ({ key: thread.session.id, thread, slim: true })) : []),
    ]
  }, [filters, names, narrowed, older, seen, shelves, wanted])
  const canChat = holdsAnywhere(bootstrap, "chat")
  const settled = shelves?.settled.length ?? 0
  const archiving = useRef(archive)
  useEffect(() => {
    archiving.current = archive
  })
  const handlers = useMemo<RowHandlers>(
    () => ({
      open: ({ id, projectId }) => nav.navigate("Thread", { projectId, sessionId: id }),
      archive: item => void archiving.current(item),
      menu: setMenu,
    }),
    [nav],
  )
  const row = useCallback(
    ({ item: { thread, slim }, index }: { item: Line; index: number }) => {
      if (!thread) return <Shelf open={older} count={settled} onToggle={setOlder} />
      const { session: item, request } = thread
      const busy = item.status === "running" || item.status === "waiting"
      return (
        <HomeRow
          session={item}
          request={request}
          project={names.get(item.projectId)}
          unread={unread(seen, item)}
          slim={slim}
          swipes={!busy && !request && writable && holds(bootstrap, item.projectId, "manage")}
          index={index}
          arriving={arriving}
          handlers={handlers}
        />
      )
    },
    [arriving, bootstrap, handlers, names, older, seen, settled, writable],
  )

  const scrolled = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y
    depth.value = y
    if (Math.abs(y - last.current) < 8 && y > 8) return
    setWide(y <= 8 || y < last.current)
    last.current = y
  }

  return (
    <View style={[styles.fill, { backgroundColor: theme.canvas }]} testID="Screen.06">
      <Sky height={300} scroll={depth} />
      <HomeBar
        text={text}
        searching={searching}
        filtered={narrowed}
        onText={setText}
        onSearch={next => {
          setSearching(next)
          if (!next) setText("")
        }}
        onFilter={() => setFiltering(true)}
        onHost={() => setPicking(true)}
      />
      {bootstrap || !status || !ENDED.has(status.view.state) ? <ConnectionStrip /> : null}
      <UpdateStrip />
      {!bootstrap && status && ENDED.has(status.view.state) ? (
        <Empty
          icon={CloudOff}
          title={status.label}
          detail={status.detail}
          action="See what to do"
          onAction={() => nav.navigate("Connection")}
        />
      ) : !bootstrap ? (
        <>
          <Skeleton rows={6} />
          {slow ? (
            <Banner
              title="Taking longer than usual"
              action="See why"
              onAction={() => nav.navigate("Connection")}
            />
          ) : null}
        </>
      ) : !bootstrap.projects.length ? (
        <Empty
          icon={Folder}
          title="No projects shared yet"
          detail="Pick them for this phone on your computer."
        >
          <Trail steps={["Settings", "Mobile", "This phone"]} />
        </Empty>
      ) : (
        <Animated.FlatList
          itemLayoutAnimation={shuffle(reduced)}
          data={lines}
          keyExtractor={keyOf}
          onScroll={scrolled}
          scrollEventThrottle={32}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={12}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[theme.link]}
              progressBackgroundColor={theme.raised}
            />
          }
          renderItem={row}
          windowSize={9}
          maxToRenderPerBatch={8}
          ListEmptyComponent={
            wanted || narrowed ? (
              <Empty
                icon={SearchX}
                title="No chats match"
                detail={wanted ? `Nothing here is called “${text.trim()}”.` : "Try another filter."}
              />
            ) : (
              <Empty
                icon={MessageSquare}
                title="No chats yet"
                action={canChat ? "New chat" : undefined}
                onAction={() => nav.navigate("NewChat")}
              />
            )
          }
          ListFooterComponent={
            wanted ? (
              <View style={styles.everywhere}>
                <Button
                  label="Search messages and files"
                  kind="ghost"
                  onPress={() => nav.navigate("Search")}
                />
              </View>
            ) : undefined
          }
        />
      )}
      {canChat && lines.length ? <Fab open={wide} onPress={() => nav.navigate("NewChat")} /> : null}
      <SessionMenu session={menu} onClose={() => setMenu(null)} />
      <FilterSheet
        open={filtering}
        value={filters}
        onChange={setFilters}
        onClose={() => setFiltering(false)}
      />
      <HostSheet open={picking} onClose={() => setPicking(false)} />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: {
    flexGrow: 1,
    width: "100%",
    maxWidth: size.readable,
    alignSelf: "center",
    paddingTop: 2,
    paddingBottom: 104,
  },
  shelf: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 36,
    marginTop: space.sm,
    paddingHorizontal: size.page,
  },
  everywhere: { alignItems: "center", paddingTop: space.md },
})
