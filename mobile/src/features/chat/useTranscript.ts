import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useRef, useState } from "react"
import { query } from "../../api/client"
import { keys } from "../../api/connection"
import { asApiError, type ApiError } from "../../api/errors"
import type { Block, SessionPage } from "../../api/generated/contract"
import { useSession } from "../../app/context"
import { type Loaded, mergeLatest, mergeOlder, sameBlocks } from "./blocks"

export function useCached(sessionId: string, blockId: string): Block | undefined {
  const session = useSession()
  const queries = useQueryClient()
  const page = queries.getQueryData<SessionPage>(keys.session(session.host.hostId, sessionId))
  return page?.blocks.find(block => block.id === blockId)
}

const NONE: Loaded = { blocks: [], before: null }

export function useTranscript(sessionId: string) {
  const session = useSession()
  const [loaded, setLoaded] = useState<Loaded>(NONE)
  const [older, setOlder] = useState<{ busy: boolean; error: ApiError | null }>({ busy: false, error: null })
  const fetching = useRef<AbortController | null>(null)
  const page = useQuery<SessionPage>({
    queryKey: keys.session(session.host.hostId, sessionId),
    queryFn: ({ signal }) =>
      session.client.get("SessionPage", `/sessions/${encodeURIComponent(sessionId)}`, signal),
  })

  useEffect(() => {
    setLoaded(NONE)
    return () => fetching.current?.abort()
  }, [sessionId])

  useEffect(() => {
    if (!page.data) return
    setLoaded(current => {
      const next = mergeLatest(current, page.data)
      return { blocks: sameBlocks(current.blocks, next.blocks), before: next.before }
    })
  }, [page.data])

  const loadOlder = useCallback(async () => {
    if (!loaded.before || fetching.current) return
    const life = new AbortController()
    fetching.current = life
    setOlder({ busy: true, error: null })
    try {
      const path = query(`/sessions/${encodeURIComponent(sessionId)}`, { after: loaded.before })
      const next = await session.client.get("SessionPage", path, life.signal)
      if (!life.signal.aborted) setLoaded(current => mergeOlder(current, next))
      setOlder({ busy: false, error: null })
    } catch (error) {
      if (!life.signal.aborted) setOlder({ busy: false, error: asApiError(error) })
    } finally {
      fetching.current = null
    }
  }, [loaded.before, session, sessionId])

  return { page, blocks: loaded.blocks, more: loaded.before !== null, older, loadOlder }
}
