import { Brain } from "lucide-react-native"
import { StyleSheet, View } from "react-native"
import type { Session } from "../../api/generated/contract"
import { size, Txt, useLook } from "../../ui"

export function Working({ session }: { session: Session }) {
  const { theme } = useLook()
  return (
    <View style={styles.row} accessible accessibilityLabel="The agent is working">
      <View style={styles.slot}>
        <Brain size={15} color={theme.muted} />
      </View>
      <Txt as="label" tone="muted" numberOfLines={1} style={styles.flex}>
        {session.lastTool ?? "Thinking"}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 5.25, paddingHorizontal: size.page, minHeight: 28 },
  slot: { width: 21, height: 21, alignItems: "flex-start", justifyContent: "center" },
  flex: { flex: 1 },
})
