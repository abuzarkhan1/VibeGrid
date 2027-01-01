import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useState } from "react"
import { useSession } from "../../app/context"

export function useRefresh() {
  const session = useSession()
  const queries = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)
  const onRefresh = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      if (session.connection.writable()) await session.connection.refresh()
      else session.connection.retry()
      await queries.invalidateQueries({
        queryKey: ["host", session.host.hostId, "project"],
        refetchType: "active",
      })
      await queries.invalidateQueries({
        queryKey: ["host", session.host.hostId, "records"],
        refetchType: "active",
      })
    } catch {
      session.connection.retry()
    } finally {
      setRefreshing(false)
    }
  }, [queries, refreshing, session])
  return { refreshing, onRefresh: () => void onRefresh() }
}
