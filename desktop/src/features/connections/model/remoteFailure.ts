export function isConnectionFailure(message: string | undefined): boolean {
  if (!message) return false;
  return /offline|unreachable|not answering|no longer connected|disconnect|connection (?:closed|refused|reset|lost)|econn(refused|reset|aborted)|etimedout|timed out|timeout|socket|network|tunnel|no route|broken pipe|host is down/i.test(
    message,
  );
}

export function connectionFailureHint(
  message: string | undefined,
  machineName: string | undefined,
): string | null {
  if (!isConnectionFailure(message)) return null;
  return machineName
    ? `“${machineName}” is not answering right now. It keeps working without you; try again when it is back online.`
    : "That computer is not answering right now. Try again when it is back online.";
}

export function remoteErrorText(reason: unknown): string {
  const message =
    reason instanceof Error
      ? reason.message
      : typeof reason === "string"
        ? reason
        : String(reason ?? "");
  return message.replace(/^Error: /, "").trim();
}
