import { useInfiniteQuery } from "@tanstack/react-query"
import { query } from "../../api/client"
import { keys } from "../../api/connection"
import type { SessionList } from "../../api/generated/contract"
import { useSession } from "../../app/context"

export function useSessions(projectId: string | undefined, archived = false) {
  const session = useSession()
  const result = useInfiniteQuery({
    queryKey: keys.sessions(session.host.hostId, projectId ?? "none", archived),
    enabled: !!projectId,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }): Promise<SessionList> =>
      session.client.get(
        "SessionList",
        query(`/projects/${encodeURIComponent(projectId as string)}/sessions`, {
          after: pageParam,
          archived: archived ? 1 : undefined,
        }),
        signal,
      ),
    getNextPageParam: page => page.nextCursor,
  })
  const sessions = [
    ...new Map(result.data?.pages.flatMap(page => page.sessions).map(item => [item.id, item]) ?? []).values(),
  ]
  return { ...result, sessions }
}
