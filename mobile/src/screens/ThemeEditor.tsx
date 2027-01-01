import { Copy, RotateCcw, Share2, Trash2, Undo2 } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { useApp, usePorts, usePrefs } from "../app/context"
import { LookPreview } from "../features/settings/LookPreview"
import { useNav, useParams } from "../navigation/routes"
import {
  Actions,
  Banner,
  Button,
  Field,
  radius,
  Screen,
  Section,
  Sheet,
  size,
  space,
  Txt,
  useBack,
  useLook,
  useOverlays,
} from "../ui"
import { isHex } from "../ui/color"
import { dirty, edit, type EditorEvent, exported, openEditor, saveProblem } from "../ui/themes/editor"
import type { StoredTheme } from "../ui/themes/presets"
import { contrastIssues, type Palette, PALETTE_KEYS } from "../ui/tokens"

const NAMES: Record<keyof Palette, string> = {
  canvas: "Page",
  surface: "Rows and sheets",
  raised: "Raised areas",
  text: "Text",
  muted: "Secondary text",
  action: "Links and buttons",
  onAction: "Text on buttons",
  positive: "Success",
  inserted: "Added lines",
  danger: "Errors",
  removed: "Removed lines",
  attention: "Requests",
  notice: "Request background",
  edge: "Control edges",
  selection: "Selection",
  code: "Code",
  keyword: "Code keywords",
  literal: "Code values",
}

function Color({
  name,
  value,
  issue,
  onChange,
}: {
  name: string
  value: string
  issue?: string
  onChange: (value: string) => void
}) {
  const { theme } = useLook()
  const [text, setText] = useState(value)
  const [last, setLast] = useState(value)
  if (last !== value) {
    setLast(value)
    setText(value)
  }
  const bad = !isHex(text.trim())
  return (
    <View style={styles.color}>
      <View style={[styles.swatch, { backgroundColor: value, borderColor: theme.edge }]} />
      <View style={styles.fill}>
        <Field
          label={name}
          code
          value={text}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={7}
          error={bad ? "Use six digits, like #174EA6" : issue}
          onChangeText={next => {
            setText(next)
            if (isHex(next.trim())) onChange(next.trim())
          }}
        />
      </View>
    </View>
  )
}

export function ThemeEditor() {
  const params = useParams<"ThemeEditor">()
  const nav = useNav()
  const app = useApp()
  const { picker, uuid } = usePorts()
  const { theme } = useLook()
  const prefs = usePrefs(value => value)
  const { confirm, toast } = useOverlays()
  const saved = prefs.themes.find(item => item.id === params?.themeId)
  const [state, setState] = useState(() => {
    const palette = Object.fromEntries(PALETTE_KEYS.map(key => [key, theme[key]])) as Palette
    return openEditor(saved ?? { id: uuid(), name: `My ${theme.name} theme`, dark: theme.dark, palette })
  })
  const [output, setOutput] = useState<string | null>(null)
  const { current } = state
  const send = (event: EditorEvent) => setState(before => edit(before, event))
  const issues = new Map(
    contrastIssues(current.palette).map(item => [
      item.front,
      `Contrast ${item.ratio.toFixed(1)} on ${NAMES[item.back].toLowerCase()}. It needs ${item.needs}.`,
    ]),
  )
  const problem = saveProblem(current)
  const unsaved = dirty(state)

  const leave = async () => {
    if (
      unsaved &&
      !(await confirm({
        title: "Leave without saving?",
        body: "Your changes to this theme are lost.",
        action: "Leave",
        danger: true,
      }))
    )
      return
    nav.goBack()
  }
  useBack(() => {
    if (!unsaved) return false
    void leave()
    return true
  })
  const store = (entry: StoredTheme) => {
    app.prefs.set({
      themes: [...prefs.themes.filter(item => item.id !== entry.id), entry].slice(-20),
      theme: `custom:${entry.id}`,
    })
  }
  return (
    <View style={styles.fill}>
      <Screen
        title="Theme editor"
        testID="Screen.40"
        onBack={() => void leave()}
        trailing={
          <Actions
            items={[
              { icon: Undo2, label: "Undo", onPress: () => send({ kind: "undo" }) },
              { icon: RotateCcw, label: "Reset", onPress: () => send({ kind: "reset" }) },
            ]}
          />
        }
        footer={
          <Button
            label="Save on this phone"
            kind="primary"
            disabled={!!problem}
            reason={problem ?? undefined}
            onPress={() => {
              store({ ...current, name: current.name.trim() })
              toast("Theme saved")
              nav.goBack()
            }}
          />
        }
      >
        <Section title="Preview" plain>
          <LookPreview values={prefs} entry={current} />
        </Section>
        <Section>
          <View style={styles.pad}>
            <Field
              label="Name"
              value={current.name}
              maxLength={40}
              onChangeText={value => send({ kind: "name", value })}
            />
            {issues.size ? (
              <Banner
                tone="attention"
                title={`${issues.size} ${issues.size === 1 ? "color is" : "colors are"} hard to read`}
              />
            ) : null}
            {PALETTE_KEYS.map(key => (
              <Color
                key={key}
                name={NAMES[key]}
                value={current.palette[key]}
                issue={issues.get(key)}
                onChange={value => send({ kind: "color", key, value })}
              />
            ))}
            {saved ? (
              <Button
                label="Duplicate"
                icon={Copy}
                onPress={() => {
                  setState(openEditor({ ...current, id: uuid(), name: `${current.name} copy`.slice(0, 40) }))
                  toast("You are now editing a copy")
                }}
              />
            ) : null}
            <Button label="Export the colors" icon={Share2} onPress={() => setOutput(exported(current))} />
            {saved ? (
              <Button
                label="Delete this theme"
                icon={Trash2}
                kind="danger"
                onPress={async () => {
                  const ok = await confirm({
                    title: "Delete this theme?",
                    body: "It is removed from this phone. Your computer is not changed.",
                    target: saved.name,
                    action: "Delete",
                    danger: true,
                  })
                  if (!ok) return
                  app.prefs.set({
                    themes: prefs.themes.filter(item => item.id !== saved.id),
                    ...(prefs.theme === `custom:${saved.id}` ? { theme: "signature" as const } : {}),
                  })
                  nav.goBack()
                }}
              />
            ) : null}
            <Txt as="caption" tone="muted">
              Only changes this phone.
            </Txt>
          </View>
        </Section>
      </Screen>
      <Sheet
        open={!!output}
        onClose={() => setOutput(null)}
        title="Export the colors"
        footer={
          <Button
            label="Save to a file"
            kind="primary"
            onPress={() =>
              void picker
                .save("vibegrid-theme.json", "application/json", output ?? "")
                .then(done => {
                  if (done) {
                    toast("Saved")
                    setOutput(null)
                  }
                })
                .catch(() => toast("The file could not be saved."))
            }
          />
        }
      >
        <View style={styles.pad}>
          <Txt tone="muted">The file has the theme name and colors, and nothing else.</Txt>
          <Txt as="code" selectable>
            {output}
          </Txt>
        </View>
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { padding: size.gutter, gap: space.lg },
  color: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
  swatch: { width: 48, height: 48, borderRadius: radius.control, borderWidth: 1, marginTop: 24 },
})
