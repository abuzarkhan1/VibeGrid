export function when(at: number, timeZone?: string) {
  const options = {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  } as const
  try {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone }).format(at)
  } catch {
    return new Intl.DateTimeFormat("en-GB", options).format(at)
  }
}
