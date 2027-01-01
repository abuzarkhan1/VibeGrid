import { ChevronDown, ClipboardPaste, Copy, Keyboard, Power, SquareTerminal } from "lucide-react-native"
import { type ComponentRef, memo, useEffect, useMemo, useRef, useState } from "react"
import {
  AppState,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useStore } from "zustand"
import { explain } from "../api/errors"
import {
  useApp,
  useBootstrap,
  useGrant,
  usePorts,
  useSession,
  useShield,
  useSubmit,
  useWritable,
} from "../app/context"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { control, lineCount, multiline, pasteText, type Special, special } from "../features/terminal/keys"
import { ShellSession } from "../features/terminal/session"
import { type Line, type Run, runs } from "../features/terminal/vt"
import { useNav, useParams } from "../navigation/routes"
import {
  Banner,
  Button,
  Detail,
  Empty,
  Header,
  IconButton,
  Sheet,
  size,
  space,
  Txt,
  useBack,
  useLook,
  useOverlays,
} from "../ui"
import { family, type as roles } from "../ui/typography"
import { readable } from "../ui/color"

const FONT = 12
const ROW = 17
const CELL = 0.6

const Piece = memo(function Piece({ run, cursor }: { run: Run; cursor: boolean }) {
  const { theme } = useLook()
  const { style } = run
  const back = style.back ?? theme.canvas
  const front = style.front ?? theme.code
  const flip = style.inverse !== (cursor && !!run.cursor)
  const ink = flip ? back : front
  const paper = flip ? front : style.back ? back : undefined
  return (
    <Txt
      as="code"
      allowFontScaling={false}
      style={[
        roles.code,
        styles.cell,
        {
          color: style.hidden ? paper ?? theme.canvas : readable(ink, [paper ?? theme.canvas], 3),
          backgroundColor: paper,
          opacity: style.dim ? 0.7 : 1,
          fontFamily: style.bold ? family.codeStrong : family.code,
          fontStyle: style.italic ? "italic" : "normal",
          textDecorationLine: style.underline ? "underline" : style.strike ? "line-through" : "none",
        },
      ]}
    >
      {run.text}
    </Txt>
  )
})

const TermLine = memo(
  function TermLine({ line, cursorAt }: { line: Line; stamp: number; cursorAt: number }) {
    return (
      <Txt as="code" allowFontScaling={false} numberOfLines={1} style={styles.cell}>
        {runs(line, cursorAt).map((run, at) => (
          <Piece key={at} run={run} cursor={cursorAt >= 0} />
        ))}{" "}
      </Txt>
    )
  },
  (one, two) => one.line === two.line && one.stamp === two.stamp && one.cursorAt === two.cursorAt,
)

const SHOWN = 400
const KEYS: { label: string; key: Special; spoken: string }[] = [
  { label: "Esc", key: "escape", spoken: "Escape" },
  { label: "Tab", key: "tab", spoken: "Tab" },
  { label: "↑", key: "up", spoken: "Up" },
  { label: "↓", key: "down", spoken: "Down" },
  { label: "←", key: "left", spoken: "Left" },
  { label: "→", key: "right", spoken: "Right" },
  { label: "Home", key: "home", spoken: "Home" },
  { label: "End", key: "end", spoken: "End" },
]

function Shell({ shell, onKill }: { shell: ShellSession; onKill: () => void }) {
  const { theme } = useLook()
  const { clock, guard } = usePorts()
  const app = useApp()
  const { confirm } = useOverlays()
  const view = useStore(shell.store)
  const [ctrl, setCtrl] = useState(false)
  const [typed, setTyped] = useState("")
  const [near, setNear] = useState(true)
  const [, tick] = useState(0)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const { terminal } = shell
  const all = terminal.lines()
  const lines = all.slice(-SHOWN)
  const cursorRow = terminal.shown ? lines.length - terminal.rows + terminal.cursor.y : -1
  const minutes = view.expiresAt ? Math.max(0, Math.ceil((view.expiresAt - clock.now()) / 60000)) : null
  const live = view.state === "live"

  useEffect(() => {
    const timer = setInterval(() => tick(value => value + 1), 15000)
    return () => clearInterval(timer)
  }, [])

  const send = (text: string) => {
    if (!text) return
    const [first = ""] = text
    if (ctrl) {
      shell.type(control(first) + text.slice(first.length))
      setCtrl(false)
    } else shell.type(text.replace(/\n/g, "\r"))
  }

  const paste = async () => {
    const text = await guard.paste().catch(() => "")
    if (!text) return
    if (multiline(text)) {
      const ok = await confirm({
        title: `Paste ${lineCount(text)} lines?`,
        body: "Each line can run as its own command on your computer.",
        target: text.trim().slice(0, 400),
        action: "Paste",
        danger: true,
      })
      if (!ok) return
    }
    shell.type(pasteText(text, terminal.bracketed))
  }

  return (
    <View style={styles.fill}>
      <View style={styles.status}>
        <Txt
          as="caption"
          tone={live ? "positive" : "attention"}
          style={styles.fill}
          accessibilityLiveRegion="polite"
        >
          {live
            ? `Live${minutes === null ? "" : ` · ends in ${minutes} min`}`
            : view.state === "closed"
            ? "Ended"
            : view.state === "opening"
            ? "Opening"
            : "Not connected"}
        </Txt>
        <IconButton
          icon={Copy}
          label="Copy everything on screen"
          tone="muted"
          onPress={() => void app.clipboard.copy(terminal.text().split("\n").slice(-SHOWN).join("\n"))}
        />
        <IconButton
          icon={ClipboardPaste}
          label="Paste"
          tone="muted"
          disabled={!live}
          onPress={() => void paste()}
        />
        <IconButton icon={Power} label="End the terminal" tone="danger" onPress={onKill} />
      </View>
      {view.gap ? <Banner title="Some older output was dropped" /> : null}
      {view.state === "closed" ? (
        <Banner
          tone="attention"
          title={explain(view.code ?? "shell_closed")}
          detail="Grant a new session on your computer to continue."
        />
      ) : view.state === "reconnecting" || view.state === "detached" ? (
        <Banner
          tone="attention"
          title="The connection dropped"
          detail="Check the last command before you type again. Nothing is sent twice."
          action="Reconnect"
          onAction={() => {
            shell.detach()
            void shell.attach()
          }}
        />
      ) : null}
      <Pressable
        style={styles.fill}
        accessible={false}
        onPress={() => input.current?.focus()}
        onLayout={({ nativeEvent: { layout } }) =>
          shell.resize(
            Math.floor((layout.width - space.md * 2) / (FONT * CELL)),
            Math.floor((layout.height - space.sm * 2) / ROW),
          )
        }
      >
        <ScrollView
          ref={scroll}
          style={styles.fill}
          contentContainerStyle={styles.view}
          keyboardShouldPersistTaps="always"
          onContentSizeChange={() => near && scroll.current?.scrollToEnd({ animated: false })}
          onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) =>
            setNear(contentSize.height - contentOffset.y - layoutMeasurement.height < ROW * 2)
          }
          scrollEventThrottle={64}
          accessibilityLabel="Terminal output"
          testID="Terminal.output"
        >
          {lines.map((line, at) => (
            <TermLine
              key={all.length - lines.length + at}
              line={line}
              stamp={line.stamp}
              cursorAt={at === cursorRow ? terminal.cursor.x : -1}
            />
          ))}
        </ScrollView>
      </Pressable>
      {near ? null : (
        <Button
          label="Jump to latest"
          icon={ChevronDown}
          kind="ghost"
          onPress={() => scroll.current?.scrollToEnd({ animated: false })}
        />
      )}
      <TextInput
        ref={input}
        testID="Terminal.input"
        accessibilityLabel="Terminal input"
        value={typed}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        spellCheck={false}
        keyboardType="visible-password"
        submitBehavior="submit"
        editable={live}
        onKeyPress={event => {
          if (event.nativeEvent.key === "Backspace" && !typed)
            shell.type(special("backspace", terminal.appKeys))
        }}
        onChangeText={text => {
          send(text)
          setTyped("")
        }}
        onSubmitEditing={() => shell.type("\r")}
        style={[styles.hidden, { color: theme.canvas }]}
      />
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        style={[styles.keys, { borderColor: theme.line }]}
      >
        <Pressable
          accessibilityRole="togglebutton"
          accessibilityState={{ checked: ctrl }}
          accessibilityLabel="Control"
          onPress={() => setCtrl(!ctrl)}
          style={[styles.key, ctrl && { backgroundColor: theme.selection }]}
        >
          <Txt as="label">Ctrl</Txt>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Interrupt, Control C"
          onPress={() => shell.type(control("c"))}
          style={styles.key}
        >
          <Txt as="label">^C</Txt>
        </Pressable>
        {KEYS.map(item => (
          <Pressable
            key={item.key}
            accessibilityRole="button"
            accessibilityLabel={item.spoken}
            onPress={() => shell.type(special(item.key, terminal.appKeys))}
            style={({ pressed }) => [styles.key, pressed && { backgroundColor: theme.pressed }]}
          >
            <Txt as="label">{item.label}</Txt>
          </Pressable>
        ))}
        <IconButton icon={Keyboard} label="Show the keyboard" onPress={() => input.current?.focus()} />
      </ScrollView>
    </View>
  )
}

export function Terminal() {
  const { projectId } = useParams<"Terminal">()
  const nav = useNav()
  const app = useApp()
  const { device } = usePorts()
  const session = useSession()
  const submit = useSubmit()
  const writable = useWritable()
  const bootstrap = useBootstrap()
  const { theme } = useLook()
  const insets = useSafeAreaInsets()
  const { confirm, toast } = useOverlays()
  const granted = useGrant(projectId, "shell")
  const project = bootstrap?.projects.find(item => item.id === projectId)
  const lease = bootstrap?.leases.find(item => item.projectId === projectId)
  const [shell, setShell] = useState<ShellSession | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)

  useShield()

  useEffect(() => {
    if (!shell) return
    device.holdKeys(true)
    return () => device.holdKeys(false)
  }, [shell, device])

  useEffect(() => {
    if (!shell) return
    const watch = AppState.addEventListener("change", state => {
      if (state === "background") shell.detach()
      else if (state === "active" && shell.store.getState().state === "detached") void shell.attach()
    })
    return () => {
      watch.remove()
      shell.detach()
    }
  }, [shell])

  useEffect(() => {
    if (!granted && shell) {
      shell.detach()
      setShell(null)
    }
  }, [granted, shell])

  const open = async () => {
    if (!lease) return
    setAsking(false)
    if (
      app.lock.store.getState().secure &&
      !(await app.lock.confirm("Open a terminal", "Commands run as you on your computer."))
    )
      return
    setBusy(true)
    const result = await submit({ kind: "openShell", projectId, leaseId: lease.id }, "0")
    setBusy(false)
    if (result.state !== "applied" && result.code !== "already_exists") {
      toast(explain(result.code))
      return
    }
    const next = new ShellSession(session.client, lease.id)
    setShell(next)
    void next.attach()
  }

  const kill = async () => {
    if (!shell) return
    const ok = await confirm({
      title: "End this terminal?",
      body: "Anything running in it stops. Go back instead to leave it running.",
      target: project?.name,
      host: session.host.name,
      action: "End",
      danger: true,
    })
    if (!ok) return
    const { leaseId } = shell
    shell.detach()
    setShell(null)
    const result = await submit({ kind: "closeShell", projectId, leaseId }, "0")
    if (result.state !== "applied" && result.code !== "lease_expired") toast(explain(result.code))
  }

  useBack(() => {
    nav.goBack()
    return true
  })

  const intro = useMemo(
    () => [
      { label: "Computer", value: session.host.name },
      { label: "Project folder", value: project?.name ?? "" },
      { label: "Runs as", value: "You, with your own account" },
    ],
    [project, session.host.name],
  )

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[
        styles.fill,
        {
          backgroundColor: theme.canvas,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
      testID="Screen.22"
    >
      <Header
        title="Terminal"
        subtitle={`${project?.name ?? ""} · ${session.host.name}`}
        onBack={() => nav.goBack()}
      />
      <ConnectionStrip />
      {!granted ? (
        <Empty icon={SquareTerminal} title="The terminal is off here" detail="Allow it on your computer." />
      ) : shell ? (
        <Shell shell={shell} onKill={() => void kill()} />
      ) : lease ? (
        <Empty
          icon={SquareTerminal}
          title="Terminal ready"
          action="Open terminal"
          onAction={() => writable && !busy && setAsking(true)}
        />
      ) : (
        <Empty icon={SquareTerminal} title="Allow it on your computer" detail="A session lasts 15 minutes." />
      )}
      <Sheet
        open={asking}
        onClose={() => setAsking(false)}
        title="Open a terminal?"
        footer={
          <Button
            label="Open"
            kind="primary"
            busy={busy}
            onPress={() => void open()}
            testID="Terminal.open"
          />
        }
      >
        <View style={styles.sheet}>
          <Txt>Commands you type run on your computer and are not limited to this project.</Txt>
          {intro.map(item => (
            <Detail key={item.label} {...item} />
          ))}
        </View>
      </Sheet>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  status: { flexDirection: "row", alignItems: "center", paddingStart: size.page },
  view: { paddingHorizontal: space.md, paddingVertical: space.sm },
  cell: { fontSize: FONT, lineHeight: ROW, height: ROW, direction: "ltr" },
  hidden: { height: 1, padding: 0, opacity: 0.01 },
  keys: { flexGrow: 0, borderTopWidth: StyleSheet.hairlineWidth },
  key: {
    minWidth: size.touch,
    height: size.touch,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
  },
  sheet: { paddingHorizontal: size.page, gap: space.md },
})
