import { FlashList, type FlashListRef } from "@shopify/flash-list"
import { ArrowDown } from "lucide-react-native"
import { memo, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react"
import { type NativeScrollEvent, type NativeSyntheticEvent, StyleSheet, View } from "react-native"
import type { Block, Session } from "../../api/generated/contract"
import { appear, Arrive, elevation, IconButton, pop, radius, space, useLook, vanish } from "../../ui"
import Animated from "react-native-reanimated"
import { Message, type MessageHandlers } from "./Message"
import { ToolGroup } from "./ToolRow"
import { findItem, type Item, items, itemType } from "./blocks"
import { Working } from "./Working"

const NEAR = 80

export type TranscriptRef = { show(blockId: string): boolean; latest(): void }

const Line = memo(function Line({
  item,
  marked,
  fresh,
  projectId,
  provider,
  handlers,
}: {
  item: Item
  marked: boolean
  fresh: Set<string>
  projectId: string
  provider: string
  handlers: MessageHandlers
}) {
  return (
    <Arrive id={item.id} fresh={fresh}>
      {item.kind === "tools" ? (
        <ToolGroup blocks={item.blocks} onOpen={handlers.onTool} />
      ) : (
        <Message
          block={item.block}
          projectId={projectId}
          provider={provider}
          handlers={handlers}
          highlighted={marked}
        />
      )}
    </Arrive>
  )
})

const keyOf = (item: Item) => item.id

export const Transcript = memo(function Transcript({
  blocks,
  session,
  handlers,
  more,
  loadingOlder,
  onOlder,
  target,
  onMissing,
  ref,
}: {
  blocks: Block[]
  session: Session
  handlers: MessageHandlers
  more: boolean
  loadingOlder: boolean
  onOlder: () => void
  target?: string
  onMissing?: () => void
  ref?: Ref<TranscriptRef>
}) {
  const { theme, reduced } = useLook()
  const list = useRef<FlashListRef<Item>>(null)
  const [near, setNear] = useState(true)
  const [marked, setMarked] = useState<string | null>(null)
  const shaped = useRef<Item[]>([])
  const data = useMemo(() => (shaped.current = items(blocks, shaped.current)), [blocks])
  const { projectId, providerLabel } = session
  const running = session.status === "running"
  const met = useRef<{ ids: Set<string>; last?: string } | null>(null)
  const fresh = useRef(new Set<string>()).current
  if (met.current?.last !== data.at(-1)?.id || !met.current) {
    const before = met.current
    const from = before ? data.findIndex(item => item.id === before.last) : -1
    if (before && from >= 0) for (const { id } of data.slice(from + 1)) if (!before.ids.has(id)) fresh.add(id)
    met.current = { ids: new Set(data.map(item => item.id)), last: data.at(-1)?.id }
  }

  const follow = useRef(!target)
  const place = useRef({ offset: 0, height: 0 })
  const sent = useMemo(() => blocks.filter(block => block.role === "user").at(-1)?.id, [blocks])
  const known = useRef(sent)

  const latest = useCallback(() => {
    follow.current = true
    list.current?.scrollToEnd({ animated: !reduced })
    setNear(true)
  }, [reduced])

  useEffect(() => {
    if (!sent || known.current === sent) return
    const first = !known.current
    known.current = sent
    if (!first) latest()
  }, [sent, latest])

  const grown = () => {
    if (follow.current) list.current?.scrollToEnd({ animated: false })
  }

  const show = useCallback(
    (blockId: string) => {
      const index = findItem(data, blockId)
      if (index < 0) return false
      follow.current = false
      void list.current?.scrollToIndex({ index, animated: !reduced, viewPosition: 0.2 })
      setMarked(blockId)
      return true
    },
    [data, reduced],
  )
  useImperativeHandle(ref, () => ({ show, latest }), [show, latest])

  useEffect(() => {
    if (!marked) return
    const timer = setTimeout(() => setMarked(null), 2500)
    return () => clearTimeout(timer)
  }, [marked])

  const shown = useRef<string | null>(null)
  useEffect(() => {
    if (!target || shown.current === target || !data.length) return
    if (show(target)) shown.current = target
    else if (more) {
      if (!loadingOlder) onOlder()
    } else {
      shown.current = target
      onMissing?.()
    }
  }, [target, data, show, more, loadingOlder, onOlder, onMissing])

  const scrolled = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
    const close = contentSize.height - contentOffset.y - layoutMeasurement.height < NEAR
    const before = place.current
    place.current = { offset: contentOffset.y, height: contentSize.height }
    if (close) follow.current = true
    else if (before.height === contentSize.height && contentOffset.y < before.offset) follow.current = false
    if (close !== near) setNear(close)
  }

  const line = useCallback(
    ({ item }: { item: Item }) => (
      <Line
        item={item}
        marked={marked === item.id}
        fresh={fresh}
        projectId={projectId}
        provider={providerLabel}
        handlers={handlers}
      />
    ),
    [fresh, handlers, marked, projectId, providerLabel],
  )

  return (
    <Animated.View entering={appear(reduced)} style={styles.fill}>
      <FlashList
        ref={list}
        data={data}
        extraData={marked}
        keyExtractor={keyOf}
        getItemType={itemType}
        renderItem={line}
        ItemSeparatorComponent={Gap}
        contentContainerStyle={styles.content}
        maintainVisibleContentPosition={{
          autoscrollToBottomThreshold: 0.1,
          animateAutoScrollToBottom: false,
          startRenderingFromBottom: !target,
        }}
        onStartReached={() => more && onOlder()}
        onStartReachedThreshold={0.5}
        onScroll={scrolled}
        onContentSizeChange={grown}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={
          running ? (
            <View style={styles.live}>
              <Working session={session} />
            </View>
          ) : null
        }
        ListFooterComponentStyle={styles.foot}
        testID="Thread.transcript"
      />
      {near ? null : (
        <Animated.View
          entering={pop(reduced)}
          exiting={vanish(reduced)}
          style={[
            styles.jump,
            running && styles.raised,
            { backgroundColor: theme.composer, borderColor: theme.composerLine },
          ]}
        >
          <IconButton icon={ArrowDown} label="Jump to latest" onPress={latest} />
        </Animated.View>
      )}
    </Animated.View>
  )
})

const Gap = () => <View style={styles.gap} />

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingTop: 16, paddingBottom: 12 },
  gap: { height: space.sm },
  live: { paddingBottom: 44 },
  foot: { paddingTop: space.sm },
  raised: { bottom: 56 },
  jump: {
    position: "absolute",
    bottom: space.md,
    alignSelf: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    elevation: elevation.floating,
  },
})
