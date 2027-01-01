import { type CheckRow, report } from "../../api/connectivity"
import { redact } from "../../security/redact"
import { useApp, useBootstrap, useConnection, useMaybeSession, usePorts } from "../../app/context"

export function useReport() {
  const app = useApp()
  const ports = usePorts()
  const session = useMaybeSession()
  const view = useConnection()
  const bootstrap = useBootstrap()
  return (checks: CheckRow[]) =>
    redact(
      JSON.stringify(
        report({
          clock: ports.clock,
          build: ports.device.build,
          view,
          bootstrap,
          checks,
          samples: session?.client.samples ?? [],
          events: app.log.recent(),
        }),
        null,
        2,
      ),
    )
}
