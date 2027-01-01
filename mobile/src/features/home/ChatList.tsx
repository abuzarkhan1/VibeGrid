import { useMemo } from "react"
import { StyleSheet, View } from "react-native"
import { useStore } from "zustand"
import type { Session } from "../../api/generated/contract"
import { useBootstrap, useSession } from "../../app/context"
import { unread } from "../../state/seen"
import { Screen, Section } from "../../ui"
import { byActivity } from "./group"
import { SessionRow } from "./SessionRow"

export function ChatList({ selected, onOpen }: { selected: string; onOpen: (session: Session) => void }) {
  const bootstrap = useBootstrap()
  const seen = useStore(useSession().seen.store)
  const groups = useMemo(
    () =>
      (bootstrap?.projects ?? []).flatMap(project => {
        const chats = (bootstrap?.sessions ?? [])
          .filter(item => item.projectId === project.id && !item.archived)
          .sort(byActivity)
        return chats.length ? [{ project, chats }] : []
      }),
    [bootstrap],
  )
  return (
    <View style={styles.fill} testID="Thread.master">
      <Screen title="Chats">
        {groups.map(({ project, chats }) => (
          <Section key={project.id} title={project.name} plain>
            {chats.map(item => (
              <SessionRow
                key={item.id}
                session={item}
                unread={unread(seen, item)}
                selected={item.id === selected}
                onPress={() => onOpen(item)}
              />
            ))}
          </Section>
        ))}
      </Screen>
    </View>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
