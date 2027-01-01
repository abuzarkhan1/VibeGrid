import { Bot, Plug, Sparkles } from "lucide-react-native"
import { useState } from "react"
import { useStore } from "zustand"
import { StyleSheet } from "react-native"
import { query } from "../api/client"
import { keys } from "../api/connection"
import { useBootstrap, useRead, useSession } from "../app/context"
import { choiceLabel, ModelPicker, useCatalog, validChoice } from "../features/chat/ModelPicker"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { useNav, useParams } from "../navigation/routes"
import { holdsAnywhere } from "../security/grants"
import { Loaded } from "../app/Loaded"
import { Button, Empty, Row, Screen, Section, size, Txt } from "../ui"

export function ProviderSettings() {
  const params = useParams<"ProviderSettings">()
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const [picked, setPicked] = useState(params?.projectId)
  const [choosing, setChoosing] = useState(false)
  const projectId = picked ?? bootstrap?.projects[0]?.id
  const catalog = useCatalog(projectId)
  const remembered = useStore(session.scoped.store, view => view.models[projectId ?? ""])
  const valid = validChoice(catalog.data, remembered ?? null)
  const skills = useRead(
    "Skills",
    keys.project(session.host.hostId, projectId ?? "none", "skills"),
    query("/skills", { project: projectId }),
    { enabled: !!projectId },
  )
  if (bootstrap && !projectId) {
    return (
      <Screen title="Agents and models" testID="Screen.28" onBack={() => nav.goBack()}>
        <Empty title="No projects shared yet" />
      </Screen>
    )
  }
  return (
    <Screen
      title="Agents and models"
      testID="Screen.28"
      onBack={() => nav.goBack()}
      banner={
        <>
          <ConnectionStrip />
          <ProjectFilter
            required
            value={projectId}
            onChange={id => setPicked(id ?? bootstrap?.projects[0]?.id)}
          />
        </>
      }
    >
      <Loaded query={catalog}>
        {data => (
          <>
            <Section title="New chats start with">
              <Row
                icon={Sparkles}
                title={valid ? choiceLabel(data, valid) : "The first ready agent"}
                onPress={() => setChoosing(true)}
                control={
                  valid && projectId ? (
                    <Button
                      label="Reset"
                      kind="ghost"
                      onPress={() => {
                        const { [projectId]: _, ...models } = session.scoped.get().models
                        session.scoped.set({ models })
                      }}
                    />
                  ) : undefined
                }
              />
            </Section>
            <Section title="Agents on your computer">
              {data.providers.map(item => {
                const efforts = [...new Set(item.models.flatMap(model => model.efforts))]
                return (
                  <Row
                    key={item.id}
                    icon={Bot}
                    iconTone={item.ready ? "positive" : "muted"}
                    title={item.label}
                    detailLines={4}
                    detail={
                      item.ready
                        ? [
                            `${item.models.length} ${item.models.length === 1 ? "model" : "models"}`,
                            efforts.join(", "),
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : item.reason ?? "Sign in on your computer"
                    }
                  />
                )
              })}
            </Section>
          </>
        )}
      </Loaded>
      <Loaded query={skills} rows={2}>
        {data => (
          <>
            <Section title="Skills">
              {data.skills.map(skill => (
                <Row key={skill.id} icon={Sparkles} title={skill.name} detail={skill.purpose} />
              ))}
              {!data.skills.length ? (
                <Txt tone="muted" style={styles.pad}>
                  No skills are set up.
                </Txt>
              ) : null}
            </Section>
            <Section title="Connected tools (MCP)">
              {data.servers.map(server => (
                <Row
                  key={server.name}
                  icon={Plug}
                  iconTone={server.status === "connected" ? "positive" : "muted"}
                  title={server.name}
                  detail={[server.status, server.tools === null ? null : `${server.tools} tools`]
                    .filter(Boolean)
                    .join(" · ")}
                />
              ))}
              {!data.servers.length ? (
                <Txt tone="muted" style={styles.pad}>
                  No tools are connected.
                </Txt>
              ) : null}
            </Section>
          </>
        )}
      </Loaded>
      {holdsAnywhere(bootstrap, "usage") ? (
        <Section>
          <Row title="Usage and limits" chevron onPress={() => nav.navigate("UsageQuota")} />
        </Section>
      ) : null}
      <Txt as="caption" tone="muted" style={styles.pad}>
        Managed on your computer.
      </Txt>
      {projectId ? (
        <ModelPicker
          open={choosing}
          projectId={projectId}
          value={valid}
          onClose={() => setChoosing(false)}
          onPick={choice => session.scoped.choose(projectId, choice)}
        />
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({ pad: { padding: size.gutter } })
