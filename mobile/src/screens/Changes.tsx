import { ChangeList } from "../features/git/ChangeList"
import { useBootstrap } from "../app/context"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useRefresh } from "../features/home/useRefresh"
import { useNav, useParams } from "../navigation/routes"
import { Banner, Screen } from "../ui"

export function Changes() {
  const { projectId, sessionId } = useParams<"Changes">()
  const nav = useNav()
  const bootstrap = useBootstrap()
  const { refreshing, onRefresh } = useRefresh()
  const project = bootstrap?.projects.find(item => item.id === projectId)
  return (
    <Screen
      title="Changes"
      subtitle={project?.name}
      testID="Screen.11"
      onBack={() => nav.goBack()}
      banner={<ConnectionStrip />}
      onRefresh={onRefresh}
      refreshing={refreshing}
    >
      {sessionId ? (
        <Banner title="Showing the whole project" detail="Changes are not tracked per chat." />
      ) : null}
      <ChangeList projectId={projectId} />
    </Screen>
  )
}
