import type { UseQueryResult } from "@tanstack/react-query"
import { type ReactNode, useEffect, useState } from "react"
import { describe, recoveryOf, asApiError } from "../api/errors"
import { Banner, Skeleton } from "../ui"

const PATIENCE = 8000

export function useSlow(waiting: boolean) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!waiting) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), PATIENCE)
    return () => clearTimeout(timer)
  }, [waiting])
  return slow
}

export function Loaded<Data>({
  query,
  rows = 4,
  children,
}: {
  query: Pick<UseQueryResult<Data>, "data" | "isError" | "error" | "isFetching" | "refetch">
  rows?: number
  children: (data: Data) => ReactNode
}) {
  const slow = useSlow(query.data === undefined && !query.isError)
  if (query.data !== undefined) {
    return (
      <>
        {query.isError ? (
          <Banner
            title="This may be out of date"
            detail={describe(query.error)}
            action="Retry"
            onAction={() => void query.refetch()}
          />
        ) : null}
        {children(query.data)}
      </>
    )
  }
  if (query.isError) {
    const retry = recoveryOf(asApiError(query.error)) !== "none"
    return (
      <Banner
        tone="danger"
        title={describe(query.error)}
        action={retry ? "Retry" : undefined}
        onAction={() => void query.refetch()}
      />
    )
  }
  return (
    <>
      <Skeleton rows={rows} />
      {slow ? <Banner title="Taking longer than usual" /> : null}
    </>
  )
}
