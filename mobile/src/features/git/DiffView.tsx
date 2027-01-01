import { FlashList, type FlashListRef } from "@shopify/flash-list"
import { type Ref, useMemo } from "react"
import { ScrollView, useWindowDimensions, View } from "react-native"
import { useLook } from "../../ui"
import { DiffLine } from "./DiffLine"
import type { DiffRow } from "./diffLines"

const LETTER = 8.45

export function DiffView({
  rows,
  wrap,
  picked,
  onPick,
  listRef,
  onHunk,
}: {
  rows: DiffRow[]
  wrap: boolean
  picked?: Set<string>
  onPick?: (key: string) => void
  listRef?: Ref<FlashListRef<DiffRow>>
  onHunk?: (hunk: number) => void
}) {
  const { width } = useWindowDimensions()
  const { scale } = useLook()
  const longest = useMemo(
    () => rows.reduce((most, row) => (row.kind === "hunk" ? most : Math.max(most, row.text.length)), 0),
    [rows],
  )
  const list = (
    <FlashList
      ref={listRef}
      data={rows}
      extraData={picked}
      keyExtractor={row => row.key}
      getItemType={row => (row.kind === "hunk" ? "hunk" : "line")}
      renderItem={({ item }) => (
        <DiffLine row={item} wrap={wrap} picked={picked?.has(item.key)} onPick={onPick} />
      )}
      onViewableItemsChanged={
        onHunk
          ? ({ viewableItems }) => viewableItems[0] && onHunk((viewableItems[0].item as DiffRow).hunk)
          : undefined
      }
    />
  )
  if (wrap) return <View style={{ flex: 1 }}>{list}</View>
  return (
    <ScrollView horizontal>
      <View style={{ width: Math.max(width, 104 + longest * LETTER * scale) }}>{list}</View>
    </ScrollView>
  )
}
