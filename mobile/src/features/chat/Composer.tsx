import {
  ArrowUp,
  AtSign,
  Camera,
  CornerDownRight,
  File,
  Image as ImageIcon,
  type LucideIcon,
  Mic,
  Plus,
  Sparkles,
  Square,
} from "lucide-react-native"
import { type ComponentRef, type ReactNode, type Ref, useEffect, useState } from "react"
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  TextInput,
  type TextInputKeyPressEvent,
  View,
} from "react-native"
import Animated from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { refusal, type Limits } from "../../api/uploads"
import { usePorts, useSession } from "../../app/context"
import type { Picked } from "../../app/ports"
import { useNav } from "../../navigation/routes"
import {
  Banner,
  Button,
  IconButton,
  pop,
  radius,
  rise,
  Row,
  Section,
  Sheet,
  size,
  space,
  Tap,
  Txt,
  useLook,
  useOverlays,
} from "../../ui"
import { alpha } from "../../ui/color"
import { scaled } from "../../ui/typography"
import { commandsFor, mentionTyped } from "./commands"
import { MentionSheet, SkillSheet } from "./MentionSheet"
import { ContextTray } from "./Trays"
import type { SendStatus, useSend } from "./useSend"
import { VoiceSheet } from "./VoiceSheet"

const GLOWS = { transitionProperty: "borderColor", transitionDuration: 220 } as const
const FADES = { transitionProperty: "backgroundColor", transitionDuration: 160 } as const

type Sending = ReturnType<typeof useSend>

export function Composer({
  draftKey,
  projectId,
  sending,
  running,
  canChat,
  canAttach,
  canSteer,
  operations,
  limits,
  placeholder,
  onSend,
  onSteer,
  onStop,
  onCommand,
  stopping,
  extra,
  ref,
  testPrefix,
}: {
  draftKey: string
  projectId: string
  sending: Sending
  running: boolean
  canChat: boolean
  canAttach: boolean
  canSteer: boolean
  operations: string[]
  limits: Limits | undefined
  placeholder: string
  onSend: () => void
  onSteer?: () => void
  onStop?: () => void
  onCommand?: (name: string) => void
  stopping?: boolean
  extra?: ReactNode
  ref?: Ref<ComponentRef<typeof TextInput>>
  testPrefix: string
}) {
  const { theme, scale, reduced } = useLook()
  const insets = useSafeAreaInsets()
  const session = useSession()
  const { picker, permit } = usePorts()
  const { toast } = useOverlays()
  const nav = useNav()
  const [typing, setTyping] = useState(false)
  const [sheet, setSheet] = useState<"attach" | "mention" | "skills" | "voice" | null>(null)
  const [grown, setGrown] = useState(false)
  const [tall, setTall] = useState(0)
  const [side, setSide] = useState(size.touch * 2)
  const { draft, uploads, blocked, busy, status } = sending
  const text = draft.text
  const ready = !!text.trim() && !blocked && canChat
  const expanded = !!text && (grown || text.length > 18 || text.includes("\n"))
  useEffect(() => {
    if (!text) setGrown(false)
  }, [text])
  const commands = commandsFor(text, operations, running)
  const body = scaled("body", scale)
  const change = (next: string) => {
    session.drafts.change(draftKey, { text: next })
    if (canChat && mentionTyped(text, next)) setSheet("mention")
  }

  const attach = async (pick: () => Promise<Picked[]>) => {
    setSheet(null)
    try {
      const files = await pick()
      for (const file of files) {
        const problem = refusal(
          file,
          session.uploads.of(draftKey),
          limits ?? { attachments: 0, fileBytes: 0, turnBytes: 0 },
        )
        if (problem) {
          toast(problem)
          await picker.release(file.id).catch(() => undefined)
        } else session.uploads.add(draftKey, projectId, [file])
      }
    } catch {
      toast("That could not be attached. Your message is unchanged.")
    }
  }

  const takePhoto = async () => {
    const answer = await permit("camera")
    if (answer !== "granted") {
      setSheet(null)
      toast("The camera is off. You can allow it in Android settings.")
      return
    }
    await attach(picker.camera)
  }

  const keyed = (event: TextInputKeyPressEvent) => {
    const native = event.nativeEvent as { key: string } & { ctrlKey?: boolean }
    if (native.key === "Enter" && native.ctrlKey && ready && !busy) onSend()
  }

  if (!canChat) {
    return (
      <View style={{ paddingBottom: insets.bottom }}>
        <Banner title="Read only" detail="You can follow this chat, not write in it." />
      </View>
    )
  }

  const line = (body.lineHeight ?? 23) as number
  const padding = Math.max(10.5, (size.touch - line) / 2)
  return (
    <View style={[styles.wrap, { paddingBottom: 6 + Math.max(insets.bottom, 6) }]}>
      {commands.length ? (
        <Animated.View
          entering={rise(reduced)}
          style={[styles.commands, { backgroundColor: theme.composer, borderColor: theme.composerLine }]}
        >
          {commands.map(command => (
            <Row
              key={command.name}
              title={`/${command.name}`}
              detail={command.available ? command.detail : `${command.detail}. Not available right now.`}
              disabled={!command.available}
              onPress={() => {
                change("")
                onCommand?.(command.name)
              }}
            />
          ))}
        </Animated.View>
      ) : null}
      <Animated.View
        style={[
          styles.box,
          { backgroundColor: theme.composer, borderColor: theme.composerLine },
          !!theme.art && { boxShadow: theme.art.lift },
          !!theme.art && !reduced && GLOWS,
          !!theme.art && typing && { borderColor: theme.signal },
        ]}
      >
        <ContextTray
          draftKey={draftKey}
          draft={draft}
          uploads={uploads}
          onOpen={upload => nav.navigate("AttachmentPreview", { uploadId: upload.id })}
        />
        <View>
          <TextInput
            ref={ref}
            testID={`${testPrefix}.composer`}
            accessibilityLabel="Message"
            value={text}
            onChangeText={change}
            onKeyPress={keyed}
            onContentSizeChange={event => {
              const next = event.nativeEvent.contentSize.height
              setTall(next)
              if (text && next - (Platform.OS === "web" ? padding * 2 : 0) > line * 1.5) setGrown(true)
            }}
            placeholder={placeholder}
            placeholderTextColor={theme.muted}
            selectionColor={theme.signal}
            cursorColor={theme.signal}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            multiline
            numberOfLines={1}
            maxLength={48000}
            maxFontSizeMultiplier={2}
            style={[
              body,
              styles.input,
              {
                color: theme.text,
                paddingVertical: padding,
                minHeight: expanded ? line * 2 + padding : size.touch,
                maxHeight: line * 6 + padding * 2,
                marginBottom: expanded ? 44 : 0,
                paddingStart: expanded ? 16 : 46,
                paddingEnd: expanded ? 16 : side,
              },
              Platform.OS === "web" && expanded && { height: Math.max(tall, line * 2 + padding) },
            ]}
          />
          <View pointerEvents="box-none" style={styles.bar}>
            <IconButton icon={Plus} label="Add to message" onPress={() => setSheet("attach")} />
            <View pointerEvents="none" style={styles.flex} />
            <View style={styles.side} onLayout={event => setSide(event.nativeEvent.layout.width + 2)}>
              {extra ? <View style={[styles.extra, !expanded && styles.tight]}>{extra}</View> : null}
              {running && canSteer && text.trim() ? (
                <IconButton
                  icon={CornerDownRight}
                  label="Steer"
                  disabled={!ready || busy}
                  onPress={onSteer}
                />
              ) : null}
              <IconButton
                icon={Mic}
                label="Speak your message"
                tone="muted"
                onPress={() => setSheet("voice")}
              />
              {running && !text.trim() ? (
                <Round
                  icon={Square}
                  label="Stop"
                  danger
                  busy={stopping}
                  disabled={!!blocked}
                  onPress={onStop}
                  testID={`${testPrefix}.stop`}
                />
              ) : (
                <Round
                  icon={ArrowUp}
                  label={running ? "Add to queue" : "Send"}
                  busy={busy}
                  disabled={!ready}
                  onPress={onSend}
                  testID={`${testPrefix}.send`}
                />
              )}
            </View>
          </View>
        </View>
      </Animated.View>
      <Note
        status={status}
        blocked={text.trim() ? blocked : null}
        running={running && !!text.trim()}
        onRecheck={id => void session.actions.recheck(id)}
      />

      <Sheet open={sheet === "attach"} onClose={() => setSheet(null)} title="Add to message">
        <Section>
          {canAttach && limits?.attachments ? (
            <>
              <Row
                icon={ImageIcon}
                plate="blue"
                title="Photos"
                onPress={() => void attach(() => picker.photos(limits.attachments))}
              />
              <Row
                icon={File}
                plate="violet"
                title="Files"
                onPress={() => void attach(() => picker.files(limits.attachments))}
              />
              <Row icon={Camera} plate="peach" title="Take a photo" onPress={() => void takePhoto()} />
            </>
          ) : (
            <Txt tone="muted" style={styles.pad}>
              Attachments are off for this project.
            </Txt>
          )}
          <Row icon={AtSign} plate="lime" title="Mention a file" onPress={() => setSheet("mention")} />
          <Row icon={Sparkles} plate="violet" title="Add a skill" onPress={() => setSheet("skills")} />
        </Section>
      </Sheet>
      <MentionSheet
        open={sheet === "mention"}
        projectId={projectId}
        onClose={() => setSheet(null)}
        onPick={chip => {
          if (draft.context.some(item => item.id === chip.id)) return
          session.drafts.change(draftKey, {
            text: text.replace(/@$/, ""),
            context: [...draft.context, chip].slice(0, 20),
          })
        }}
      />
      <SkillSheet
        open={sheet === "skills"}
        projectId={projectId}
        chosen={draft.skills}
        onClose={() => setSheet(null)}
        onPick={chip => {
          if (draft.skills.some(item => item.id === chip.id)) return
          session.drafts.change(draftKey, { skills: [...draft.skills, chip].slice(0, 20) })
        }}
      />
      <VoiceSheet
        open={sheet === "voice"}
        onClose={() => setSheet(null)}
        onUse={spoken => change(text ? `${text.trimEnd()} ${spoken}` : spoken)}
      />
    </View>
  )
}

function Round({
  icon: Icon,
  label,
  danger,
  busy,
  disabled,
  onPress,
  testID,
}: {
  icon: LucideIcon
  label: string
  danger?: boolean
  busy?: boolean
  disabled?: boolean
  onPress?: () => void
  testID: string
}) {
  const { theme, reduced } = useLook()
  const off = !!disabled || !!busy
  const back = disabled ? alpha(theme.text, 0.12) : danger ? theme.removed : theme.action
  const front = disabled ? theme.muted : danger ? theme.danger : theme.onAction
  return (
    <Tap
      depth={0.88}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      testID={testID}
      style={styles.target}
    >
      <Animated.View style={[styles.round, !reduced && FADES, { backgroundColor: back }]}>
        {busy ? (
          <ActivityIndicator size="small" color={front} />
        ) : (
          <Animated.View key={danger ? "stop" : "send"} entering={pop(reduced)}>
            <Icon size={danger ? 13 : 18} strokeWidth={2.4} color={front} fill={danger ? front : "none"} />
          </Animated.View>
        )}
      </Animated.View>
    </Tap>
  )
}

function Note({
  status,
  blocked,
  running,
  onRecheck,
}: {
  status: SendStatus
  blocked: string | null
  running: boolean
  onRecheck: (id: string) => void
}) {
  const line = blocked && status?.tone !== "attention" ? { tone: "muted" as const, text: blocked } : status
  if (!line && !running) return null
  return (
    <View style={styles.note}>
      <Txt
        as="caption"
        tone={line?.tone ?? "muted"}
        accessibilityLiveRegion="polite"
        style={styles.flex}
        testID="Delivery"
      >
        {line?.text ?? "Joins the queue."}
      </Txt>
      {line && "retry" in line && line.retry ? (
        <Button label="Check again" kind="ghost" onPress={() => onRecheck(line.retry as string)} />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    maxWidth: size.readable,
    alignSelf: "center",
    paddingHorizontal: size.dock,
    paddingTop: 6,
    gap: space.xs,
  },
  commands: { borderWidth: 1, borderRadius: radius.card, overflow: "hidden", marginBottom: space.xs },
  box: { borderWidth: 1, borderRadius: 27, paddingVertical: 2, overflow: "hidden" },
  input: { textAlignVertical: "top" },
  bar: {
    position: "absolute",
    start: 0,
    end: 0,
    bottom: 0,
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 2,
  },
  side: { flexDirection: "row", alignItems: "center" },
  extra: { maxWidth: 200, flexShrink: 1 },
  tight: { maxWidth: 104 },
  target: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  round: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  note: { flexDirection: "row", alignItems: "center", paddingHorizontal: size.gutter, minHeight: 20 },
  flex: { flex: 1 },
  pad: { padding: size.gutter },
})
