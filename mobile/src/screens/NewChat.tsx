import {
  ChevronDown,
  Folder,
  GitBranch,
  Laptop,
  type LucideIcon,
  MessageSquareOff,
} from "lucide-react-native"
import { useEffect, useState } from "react"
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native"
import { useApp, useBootstrap, useGrant, useSession } from "../app/context"
import { Composer } from "../features/chat/Composer"
import {
  choiceLabel,
  firstChoice,
  type ModelChoice,
  ModelPicker,
  useCatalog,
  validChoice,
} from "../features/chat/ModelPicker"
import { useSend } from "../features/chat/useSend"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useNav, useParams } from "../navigation/routes"
import { holds } from "../security/grants"
import { draftKey } from "../state/composer"
import { Loaded } from "../app/Loaded"
import { Banner, Button, Choice, Empty, Screen, Sheet, size, Sky, Trail, Txt, useLook } from "../ui"

export function NewChat() {
  const { theme } = useLook()
  const { height } = useWindowDimensions()
  const params = useParams<"NewChat">()
  const nav = useNav()
  const app = useApp()
  const session = useSession()
  const bootstrap = useBootstrap()
  const projects = bootstrap?.projects.filter(item => holds(bootstrap, item.id, "chat")) ?? []
  const [chosen, setChosen] = useState(params?.projectId)
  const projectId =
    chosen ??
    app.prefs.get().pinnedProjects.find(id => projects.some(item => item.id === id)) ??
    projects[0]?.id
  const project = projects.find(item => item.id === projectId)
  const catalog = useCatalog(projectId)
  const [choice, setChoice] = useState<ModelChoice | null>(null)
  const [sheet, setSheet] = useState<"project" | "model" | null>(null)
  const key = draftKey(projectId ?? "none")
  const sending = useSend(key)
  const attach = useGrant(projectId, "attach")
  const remembered = session.scoped.get().models[projectId ?? ""]
  const active = validChoice(catalog.data, choice ?? remembered ?? null) ?? firstChoice(catalog.data)

  useEffect(() => setChoice(null), [projectId])

  const send = async () => {
    if (!projectId || !active || !bootstrap) return
    const result = await sending.run(
      {
        kind: "create",
        projectId,
        provider: active.provider,
        model: active.model,
        ...(active.effort ? { effort: active.effort } : {}),
        prompt: sending.draft.text.trim(),
        ...sending.extras,
      },
      project?.revision ?? "0",
    )
    if (result?.state === "applied" && result.sessionId) {
      session.scoped.choose(projectId, active)
      nav.replace("Thread", { projectId, sessionId: result.sessionId })
    }
  }

  if (bootstrap && !projects.length) {
    return (
      <Screen title="New chat" testID="Screen.13" onBack={() => nav.goBack()}>
        <Empty
          icon={MessageSquareOff}
          title="Chatting is off for this phone"
          detail="Allow Chat for a project on your computer."
        >
          <Trail steps={["Settings", "Mobile", "This phone"]} />
        </Empty>
      </Screen>
    )
  }

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        <Screen
          title="New chat"
          testID="Screen.13"
          onBack={() => nav.goBack()}
          sky={<Sky height={height * 0.8} horizon={0.76} />}
          banner={<ConnectionStrip />}
          bottom={
            projectId ? (
              <>
                <View style={styles.context}>
                  <Control
                    icon={Folder}
                    text={project?.name ?? "Choose a project"}
                    label="Project"
                    onPress={() => setSheet("project")}
                  />
                  <Control icon={Laptop} text={session.host.name} label="Runs on" />
                  {project?.branch ? <Control icon={GitBranch} text={project.branch} label="Branch" /> : null}
                </View>
                <Composer
                  testPrefix="NewChat"
                  draftKey={key}
                  projectId={projectId}
                  sending={{
                    ...sending,
                    blocked: sending.blocked ?? (active ? null : "Choose an agent first."),
                  }}
                  running={false}
                  canChat
                  canAttach={attach}
                  canSteer={false}
                  operations={[]}
                  limits={catalog.data?.limits}
                  placeholder="Ask anything"
                  onSend={() => void send()}
                  extra={
                    <Control
                      text={
                        catalog.data?.providers
                          .find(item => item.id === active?.provider)
                          ?.models.find(item => item.id === active?.model)?.name ?? "Model"
                      }
                      label={choiceLabel(catalog.data, active)}
                      onPress={() => setSheet("model")}
                      testID="NewChat.model"
                    />
                  }
                />
              </>
            ) : undefined
          }
        >
          <View style={styles.hero}>
            <Txt as="large" center accessibilityRole="header">
              What should we work on in
            </Txt>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Project, ${project?.name ?? "none"}`}
              hitSlop={10}
              onPress={() => setSheet("project")}
              testID="NewChat.project"
              style={({ pressed }) => pressed && styles.dim}
            >
              <Txt as="large" center style={[styles.name, { textDecorationColor: theme.edge }]}>
                {`${project?.name ?? "a project"}?`}
              </Txt>
            </Pressable>
          </View>
          <Loaded query={catalog} rows={1}>
            {() =>
              active ? null : (
                <Banner
                  tone="attention"
                  title="No agent is ready"
                  detail="Sign in to one on your computer."
                />
              )
            }
          </Loaded>
        </Screen>
      </View>
      <Sheet
        open={sheet === "project"}
        onClose={() => setSheet(null)}
        title="Project"
        footer={<Button label="Done" onPress={() => setSheet(null)} />}
      >
        <Choice
          label="Project"
          value={projectId ?? ""}
          options={projects.map(item => ({ value: item.id, label: item.name, detail: item.branch }))}
          onChange={setChosen}
        />
      </Sheet>
      {projectId ? (
        <ModelPicker
          open={sheet === "model"}
          projectId={projectId}
          value={active}
          onClose={() => setSheet(null)}
          onPick={setChoice}
        />
      ) : null}
    </View>
  )
}

function Control({
  icon: Icon,
  text,
  label,
  onPress,
  testID,
}: {
  icon?: LucideIcon
  text: string
  label: string
  onPress?: () => void
  testID?: string
}) {
  const { theme } = useLook()
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={`${label}, ${text}`}
      disabled={!onPress}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.control, pressed && styles.dim]}
    >
      {Icon ? <Icon size={16} color={theme.muted} /> : null}
      <Txt as="label" medium tone="muted" numberOfLines={1} style={styles.shrink}>
        {text}
      </Txt>
      {onPress ? <ChevronDown size={10} strokeWidth={3} color={theme.muted} /> : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hero: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 28 },
  name: { textDecorationLine: "underline" },
  context: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    maxWidth: size.readable,
    alignSelf: "center",
    paddingHorizontal: 14,
    gap: 3.5,
  },
  control: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 7,
    flexShrink: 1,
  },
  shrink: { flexShrink: 1 },
  dim: { opacity: 0.6 },
})
