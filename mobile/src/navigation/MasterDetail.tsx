import { type ReactNode, useEffect, useState } from "react"
import { StyleSheet, useWindowDimensions, View } from "react-native"
import type { Hinge } from "../app/ports"
import { usePorts } from "../app/context"
import { size, useLook, useWindowClass } from "../ui"

function useHinge() {
  const { device } = usePorts()
  const [hinge, setHinge] = useState<Hinge | null>(null)
  useEffect(() => device.onHinge(next => setHinge(next.separating ? next : null)), [device])
  return hinge
}

export function MasterDetail({ master, children }: { master: ReactNode; children: ReactNode }) {
  const { theme } = useLook()
  const wide = useWindowClass() === "expanded"
  const { width, height } = useWindowDimensions()
  const hinge = useHinge()
  const upright = !!hinge && hinge.bottom - hinge.top >= height * 0.8
  const split = upright && hinge.left > 240 && width - hinge.right > 240
  const rail = size.rail
  const frame = split
    ? { width: hinge.left - rail, marginEnd: hinge.right - hinge.left }
    : { width: size.master, borderEndWidth: 1, borderEndColor: theme.line }
  return (
    <View style={styles.row}>
      {wide || split ? (
        <View key="master" style={frame}>
          {master}
        </View>
      ) : null}
      <View key="detail" style={styles.fill}>
        {children}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({ row: { flex: 1, flexDirection: "row" }, fill: { flex: 1 } })
