import { Gauge } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { time } from "../api/connectivity"
import { useBootstrap, usePorts } from "../app/context"
import { elapsed, tokens } from "../features/chat/blocks"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { useRecord } from "../features/home/useRecord"
import { money, type ProviderTotal, type Sum, usageTotals } from "../features/usage/totals"
import { useNav } from "../navigation/routes"
import { holdsAnywhere } from "../security/grants"
import { Loaded } from "../app/Loaded"
import { Banner, Empty, radius, Screen, Section, size, space, Txt, useLook } from "../ui"

const count = ({ value, partial }: Sum) =>
  value === null ? "Unavailable" : `${tokens(value)}${partial ? " or more" : ""}`

function Figures({ total }: { total: ProviderTotal }) {
  const { theme } = useLook()
  const rows = [
    ["Input", count(total.input)],
    ["Output", count(total.output)],
    ["From cache", count(total.cached)],
    [total.estimated ? "Cost, part estimated" : "Known cost", money(total.cost)],
  ]
  return (
    <View style={[styles.figures, { borderColor: theme.line }]}>
      {rows.map(([name, value]) => (
        <View key={name} style={styles.figure} accessible accessibilityLabel={`${name}, ${value}`}>
          <Txt as="label" tone="muted" style={styles.fill}>
            {name}
          </Txt>
          <Txt as="label" tone={value === "Unavailable" ? "muted" : "text"} style={styles.number}>
            {value}
          </Txt>
        </View>
      ))}
    </View>
  )
}

export function UsageQuota() {
  const nav = useNav()
  const bootstrap = useBootstrap()
  const { clock } = usePorts()
  const { theme } = useLook()
  const [projectId, setProjectId] = useState<string | undefined>()
  const usage = useRecord("Usage")
  const granted = holdsAnywhere(bootstrap, "usage")
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return (
    <Screen
      title="Usage and limits"
      testID="Screen.29"
      onBack={() => nav.goBack()}
      onRefresh={() => void usage.refetch()}
      refreshing={usage.isRefetching}
      banner={
        <>
          <ConnectionStrip />
          <ProjectFilter value={projectId} onChange={setProjectId} />
        </>
      }
    >
      {bootstrap && !granted ? (
        <Empty icon={Gauge} title="Usage is off for this phone" detail="Allow it on your computer." />
      ) : (
        <Loaded query={usage}>
          {data => {
            const totals = usageTotals(data, projectId)
            const labels = new Map(data.providers.map(item => [item.id, item.label]))
            return (
              <>
                {data.quotas.length ? (
                  <Section title="Limits">
                    {data.quotas.map((quota, at) => {
                      const used = quota.usedPercent
                      const known = typeof used === "number"
                      const high = known && used >= 90
                      const resets = quota.resetsAt
                        ? `Resets in ${elapsed(
                            Math.max(0, Math.round((quota.resetsAt - clock.now()) / 1000)),
                          )}`
                        : "Reset time unavailable"
                      return (
                        <View
                          key={`${quota.provider}-${quota.label}-${at}`}
                          style={styles.quota}
                          accessible
                          accessibilityLabel={`${labels.get(quota.provider) ?? quota.provider}, ${
                            quota.label
                          }, ${known ? `${Math.round(used)} percent used` : "unavailable"}, ${resets}`}
                        >
                          <View style={styles.figure}>
                            <Txt style={styles.fill}>{`${labels.get(quota.provider) ?? quota.provider} · ${
                              quota.label
                            }`}</Txt>
                            <Txt tone={high ? "danger" : "text"}>
                              {known ? `${Math.round(used)}% used` : "Unavailable"}
                            </Txt>
                          </View>
                          {known ? (
                            <View style={[styles.track, { backgroundColor: theme.raised }]}>
                              <View
                                style={[
                                  styles.bar,
                                  {
                                    width: `${Math.min(100, Math.max(0, used))}%`,
                                    backgroundColor: high ? theme.danger : theme.signal,
                                  },
                                ]}
                              />
                            </View>
                          ) : null}
                          <Txt as="caption" tone="muted">
                            {resets}
                          </Txt>
                        </View>
                      )
                    })}
                  </Section>
                ) : null}
                <Section title="Last 28 days">
                  <Figures total={totals.all} />
                </Section>
                {totals.providers.map(item => (
                  <Section key={item.id} title={item.label}>
                    <Figures total={item} />
                  </Section>
                ))}
                {!totals.providers.length ? <Empty title="No usage recorded here" /> : null}
                {!data.complete ? (
                  <Banner title="Some turns are missing" detail="The real total can be higher." />
                ) : null}
                <Txt as="caption" tone="muted" style={styles.note}>
                  {`Read at ${time(data.observedAt)}. Days follow ${data.timezone}${
                    zone && zone !== data.timezone ? `, and this phone is in ${zone}` : ""
                  }. Costs are in US dollars.`}
                </Txt>
              </>
            )
          }}
        </Loaded>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  figures: { marginHorizontal: size.gutter, borderTopWidth: StyleSheet.hairlineWidth },
  figure: { flexDirection: "row", alignItems: "center", minHeight: 36, gap: space.md },
  number: { fontVariant: ["tabular-nums"] },
  quota: { paddingHorizontal: size.gutter, paddingVertical: space.sm, gap: space.xs },
  track: { height: 8, borderRadius: radius.pill, overflow: "hidden" },
  bar: { height: 8, borderRadius: radius.pill },
  note: { padding: size.page },
})
