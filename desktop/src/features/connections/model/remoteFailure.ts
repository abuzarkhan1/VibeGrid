// FILE: remoteFailure.ts
// Purpose: Read what went wrong with a request to another computer, so a surface
//          offers "Reconnect" instead of printing the transport's own words. A
//          dropped tunnel recovers by asking again (the request revives it), so
//          the useful affordance is a retry, not a diagnosis.
// Layer: Connections model (pure)

/**
 * Whether the failure is the link rather than the request: the computer is
 * unreachable, the tunnel closed, or the answer never came. Those recover by
 * trying again once the link is back; everything else is the request's own
 * fault and a retry would fail the same way.
 */
export function isConnectionFailure(message: string | undefined): boolean {
  if (!message) return false;
  return /offline|unreachable|not answering|no longer connected|disconnect|connection (?:closed|refused|reset|lost)|econn(refused|reset|aborted)|etimedout|timed out|timeout|socket|network|tunnel|no route|broken pipe|host is down/i.test(
    message,
  );
}

/** One sentence for a link that is down, or null when the failure is not one. */
export function connectionFailureHint(
  message: string | undefined,
  machineName: string | undefined,
): string | null {
  if (!isConnectionFailure(message)) return null;
  return machineName
    ? `“${machineName}” is not answering right now. It keeps working without you; try again when it is back online.`
    : "That computer is not answering right now. Try again when it is back online.";
}

/**
 * The same sentence for a host error the user caused, so the raw text a bridge
 * wraps its errors in is never what they read.
 */
export function remoteErrorText(reason: unknown): string {
  const message =
    reason instanceof Error
      ? reason.message
      : typeof reason === "string"
        ? reason
        : String(reason ?? "");
  return message.replace(/^Error: /, "").trim();
}
