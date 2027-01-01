import { Archive, Folder, Pin, PinOff } from "lucide-react-native"
import { useMemo, useState } from "react"
import { StyleSheet, View } from "react-native"
import { useApp, useBootstrap, usePrefs } from "../app/context"
import type { Project } from "../api/generated/contract"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useRefresh } from "../features/home/useRefresh"
import { useNav } from "../navigation/routes"
import { Empty, Field, IconButton, Row, Screen, Section, size, Skeleton, space, Trail } from "../ui"

export function sortProjects(projects: Project[], pinned: string[], text: string) {
  const wanted = text.trim().toLowerCase()
  const mine = new Set(pinned)
  return projects
    .filter(
      item =>
        !wanted || item.name.toLowerCase().includes(wanted) || item.branch?.toLowerCase().includes(wanted),
    )
    .sort(
      (one, two) =>
        Number(mine.has(two.id)) - Number(mine.has(one.id)) ||
        two.waiting + two.running - (one.waiting + one.running) ||
        one.name.localeCompare(two.name) ||
        (one.id < two.id ? -1 : 1),
    )
}

export function Projects() {
  const nav = useNav()
  const app = useApp()
  const bootstrap = useBootstrap()
  const pinned = usePrefs(prefs => prefs.pinnedProjects)
  const [text, setText] = useState("")
  const { refreshing, onRefresh } = useRefresh()
  const list = useMemo(() => sortProjects(bootstrap?.projects ?? [], pinned, text), [bootstrap, pinned, text])
  const toggle = (id: string) =>
    app.prefs.set({
      pinnedProjects: pinned.includes(id) ? pinned.filter(item => item !== id) : [...pinned, id],
    })
  return (
    <Screen
      title="Projects"
      testID="Screen.07"
      banner={<ConnectionStrip />}
      onRefresh={onRefresh}
      refreshing={refreshing}
      trailing={<IconButton icon={Archive} label="Archived chats" onPress={() => nav.navigate("Archived")} />}
    >
      {!bootstrap ? (
        <Skeleton rows={4} />
      ) : !bootstrap.projects.length ? (
        <Empty
          icon={Folder}
          title="No projects shared yet"
          detail="Pick them for this phone on your computer."
        >
          <Trail steps={["Settings", "Mobile", "This phone"]} />
        </Empty>
      ) : (
        <>
          {bootstrap.projects.length > 5 ? (
            <View style={styles.search}>
              <Field
                label="Find a project"
                value={text}
                onChangeText={setText}
                autoCorrect={false}
                autoCapitalize="none"
              />
            </View>
          ) : null}
          <Section>
            {list.map(project => {
              const on = pinned.includes(project.id)
              const activity = [
                project.waiting ? `${project.waiting} waiting` : null,
                project.running ? `${project.running} running` : null,
              ].filter(Boolean)
              return (
                <Row
                  key={project.id}
                  icon={Folder}
                  iconTone={project.waiting ? "attention" : project.running ? "working" : "text"}
                  title={project.name}
                  detail={[project.branch, ...activity].filter(Boolean).join(" · ")}
                  onPress={() => nav.navigate("Project", { projectId: project.id })}
                  testID={`Projects.${project.id}`}
                  control={
                    <IconButton
                      icon={on ? PinOff : Pin}
                      label={on ? `Unpin ${project.name} on this phone` : `Pin ${project.name} on this phone`}
                      tone={on ? "action" : "muted"}
                      onPress={() => toggle(project.id)}
                    />
                  }
                />
              )
            })}
          </Section>
          {!list.length ? (
            <Empty title="No project matches" action="Clear" onAction={() => setText("")} />
          ) : null}
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({ search: { paddingHorizontal: size.page, paddingBottom: space.lg } })
