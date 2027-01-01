import { Bot, Copy, Send, Trash2 } from "lucide-react-native"
import { type ReactNode, useState } from "react"
import { I18nManager, StyleSheet, View } from "react-native"
import { CodeBlock } from "../features/chat/CodeBlock"
import { ToolRow } from "../features/chat/ToolRow"
import { Segments } from "../features/home/Tabs"
import {
  Badge,
  Banner,
  Button,
  Choice,
  Detail,
  Dialog,
  Empty,
  Field,
  IconButton,
  LinkArt,
  Mark,
  Row,
  RUN,
  type RunStatus,
  Screen,
  Section,
  Sheet,
  size,
  Skeleton,
  space,
  StatusPill,
  ThemeProvider,
  ToggleRow,
  Txt,
  useOverlays,
} from "../ui"
import { type Role, TEXT_SCALES } from "../ui/typography"
import type { FakeHost } from "./fakeHost"

const ROLES: Role[] = ["display", "title", "section", "body", "button", "label", "caption", "code"]
const THEMES = ["light", "dark", "amoled", "dynamic"] as const
const TOOL = { id: "tool", role: "tool", revision: "1", at: 0 } as const

function Gallery({ children }: { children: ReactNode }) {
  const [text, setText] = useState("cart total")
  const [on, setOn] = useState(true)
  const [choice, setChoice] = useState("one")
  const [open, setOpen] = useState<"sheet" | "dialog" | null>(null)
  const { toast } = useOverlays()
  const press = () => toast("Pressed")
  return (
    <>
      {children}
      <Section title="Type">
        <View style={styles.pad}>
          {ROLES.map(role => (
            <Txt key={role} as={role}>{`${role} · 0O 1lI مرحبا 日本 🚀`}</Txt>
          ))}
        </View>
      </Section>
      <Section title="Buttons">
        <View style={styles.pad}>
          {(["primary", "secondary", "ghost", "danger"] as const).map(kind => (
            <View key={kind} style={styles.row}>
              <Button label={kind} kind={kind} icon={Send} onPress={press} />
              <Button label="busy" kind={kind} busy />
              <Button label="off" kind={kind} disabled reason="Why it is off" />
            </View>
          ))}
          <View style={styles.row}>
            <IconButton icon={Copy} label="Copy" onPress={press} />
            <IconButton icon={Send} label="Send" filled onPress={press} />
            <IconButton icon={Trash2} label="Delete" tone="danger" onPress={press} />
            <IconButton icon={Copy} label="Busy" busy />
            <IconButton icon={Copy} label="Off" disabled />
            <Badge count={3} label="waiting" />
            <Badge count={120} label="waiting" />
          </View>
        </View>
      </Section>
      <Section title="Fields">
        <View style={styles.pad}>
          <Field label="Name" value={text} onChangeText={setText} help="Shown on your computer" />
          <Field label="Wrong" value={text} onChangeText={setText} error="Use a shorter name" />
          <Field label="Long" value={text} onChangeText={setText} multiline />
        </View>
        <ToggleRow title="A switch" detail="What it changes" value={on} onChange={setOn} />
        <ToggleRow title="Off by rule" value={false} disabled onChange={setOn} />
        <Choice
          label="Choice"
          value={choice}
          onChange={setChoice}
          options={[
            { value: "one", label: "One", detail: "First" },
            { value: "two", label: "Two" },
            { value: "three", label: "Three", disabled: true },
          ]}
        />
        <Segments
          label="Tabs"
          value={choice}
          onChange={setChoice}
          options={[
            { value: "one", label: "Pending 2" },
            { value: "two", label: "Resolved" },
          ]}
        />
      </Section>
      <Section title="Rows and status">
        <Row icon={Bot} title="A row" detail="Its detail" meta="2m" chevron onPress={press} />
        <Row icon={Bot} title="Selected and strong" strong selected onPress={press} />
        <Row icon={Bot} title="Not available" detail="Reason" disabled onPress={press} />
        <View style={[styles.pad, styles.row]}>
          {(Object.keys(RUN) as RunStatus[]).map(status => (
            <StatusPill key={status} status={status} />
          ))}
        </View>
        {(["info", "attention", "danger", "positive"] as const).map(tone => (
          <Banner
            key={tone}
            tone={tone}
            title={`${tone} banner`}
            detail="What happened"
            action="Retry"
            onAction={press}
          />
        ))}
      </Section>
      <Section title="Tools and code">
        {(["running", "done", "failed"] as const).map(status => (
          <ToolRow
            key={status}
            block={
              {
                ...TOOL,
                id: status,
                text: "",
                tool: { kind: "bash", title: "Edited cart.ts", status, durationMs: 4200 },
              } as never
            }
            onOpen={press}
          />
        ))}
        <View style={styles.pad}>
          <CodeBlock
            language="ts"
            text={
              'export const total = (rows: Row[]) =>\n  rows.reduce((sum, row) => sum + row.price, 0) // "cents"'
            }
          />
        </View>
      </Section>
      <Section title="Layers">
        <View style={[styles.pad, styles.row]}>
          <Button label="Sheet" onPress={() => setOpen("sheet")} />
          <Button label="Dialog" onPress={() => setOpen("dialog")} />
          <Button label="Toast" onPress={() => toast({ text: "Saved", action: "Undo", onAction: press })} />
        </View>
      </Section>
      <Section title="Empty and loading">
        <Skeleton rows={3} />
        <Empty title="All caught up" detail="Requests show up here." action="Refresh" onAction={press} />
        <View style={[styles.pad, styles.row]}>
          <Mark />
          <LinkArt />
        </View>
      </Section>
      <Sheet open={open === "sheet"} onClose={() => setOpen(null)} title="A sheet">
        <View style={styles.pad}>
          <Detail label="Command" value="npm test -- --runInBand" code />
        </View>
      </Sheet>
      <Dialog
        open={open === "dialog"}
        onClose={() => setOpen(null)}
        title="A dialog"
        actions={<Button label="Close" onPress={() => setOpen(null)} />}
      >
        <Txt>Names the target and the result.</Txt>
      </Dialog>
    </>
  )
}

export function Playground({ host, onClose }: { host: FakeHost; onClose: () => void }) {
  const [theme, setTheme] = useState<(typeof THEMES)[number]>("dark")
  const [textScale, setScale] = useState<number>(1)
  const [reducedMotion, setReduced] = useState(false)
  const [highContrast, setContrast] = useState(false)
  const [rtl, setRtl] = useState(I18nManager.isRTL)
  return (
    <ThemeProvider
      prefs={{
        theme,
        themes: [],
        desktopTheme: null,
        textScale,
        highContrast,
        reducedMotion,
        haptics: false,
        density: "comfortable",
      }}
    >
      <View style={[styles.fill, { direction: rtl ? "rtl" : "ltr" }]}>
        <Screen title="Playground" onBack={onClose} testID="Playground">
          <Gallery>
            <Segments
              label="Theme"
              value={theme}
              onChange={setTheme}
              options={THEMES.map(value => ({ value, label: value }))}
            />
            <Segments
              label="Text size"
              value={String(textScale)}
              onChange={value => setScale(Number(value))}
              options={TEXT_SCALES.map(value => ({ value: String(value), label: String(value) }))}
            />
            <ToggleRow title="Reduce motion" value={reducedMotion} onChange={setReduced} />
            <ToggleRow title="High contrast" value={highContrast} onChange={setContrast} />
            <ToggleRow title="Right to left" value={rtl} onChange={setRtl} />
            <View style={[styles.pad, styles.row]}>
              <Button label="Restart the computer" onPress={() => host.restart()} />
              <Button label="Remove this phone" onPress={() => host.revoke()} />
              <Button
                label="Go offline or online"
                onPress={() => {
                  host.offline = !host.offline
                }}
              />
            </View>
          </Gallery>
        </Screen>
      </View>
    </ThemeProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { paddingHorizontal: size.gutter, paddingVertical: space.sm, gap: space.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, alignItems: "center" },
})
