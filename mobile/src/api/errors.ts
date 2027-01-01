export type ErrorKind =
  | "network"
  | "timeout"
  | "aborted"
  | "unauthorized"
  | "forbidden"
  | "missing"
  | "conflict"
  | "reset"
  | "too_large"
  | "update"
  | "throttled"
  | "unavailable"
  | "identity"
  | "contract"
  | "rejected"

export type Recovery = "retry" | "reconnect" | "reauthorize" | "update" | "inspect" | "none"

export class ApiError extends Error {
  constructor(
    readonly kind: ErrorKind,
    readonly code: string,
    readonly requestId?: string,
    readonly retryAfterMs?: number,
  ) {
    super(code)
  }
}

export function kindOf(status: number, code: string): ErrorKind {
  if (code === "wrong_host" || code === "identity_changed") return "identity"
  switch (status) {
    case 401:
      return "unauthorized"
    case 403:
      return "forbidden"
    case 404:
      return "missing"
    case 409:
      return "conflict"
    case 410:
      return "reset"
    case 413:
      return "too_large"
    case 426:
      return "update"
    case 429:
      return "throttled"
    case 503:
    case 502:
    case 504:
      return "unavailable"
    default:
      return "rejected"
  }
}

export const asApiError = (error: unknown): ApiError =>
  error instanceof ApiError
    ? error
    : (error as { name?: string } | null)?.name === "AbortError"
    ? new ApiError("aborted", "aborted")
    : new ApiError("rejected", "internal")

export function recoveryOf(error: ApiError): Recovery {
  switch (error.kind) {
    case "network":
    case "timeout":
    case "unavailable":
      return "reconnect"
    case "unauthorized":
    case "identity":
      return "reauthorize"
    case "update":
      return "update"
    case "reset":
    case "conflict":
    case "throttled":
    case "rejected":
    case "missing":
      return "retry"
    case "contract":
      return "update"
    default:
      return "none"
  }
}

const SENTENCES: Record<string, string> = {
  action_reused: "This request was already used for something else. Try again.",
  already_exists: "Something with that name already exists.",
  already_finished: "That work already finished.",
  already_resolved: "This request was already answered.",
  attachment_missing: "An attachment expired on the computer. Attach it again.",
  cancelled: "That was cancelled.",
  conflicts: "Resolve the merge conflicts on your computer first.",
  desktop_only: "This one can only be answered on your computer.",
  digest_mismatch: "The file changed while it was uploading. Try again.",
  disabled: "Mobile access is turned off on your computer.",
  effort_unavailable: "That effort level is no longer available.",
  forbidden: "This phone does not have permission for that. You can change it on your computer.",
  git_refused: "Git refused the change. Check the project on your computer.",
  identity_changed: "This address now answers as a different computer. Pair again to continue.",
  invalid_name: "That name can not be used.",
  invalid_request: "The computer did not accept that request.",
  invite_expired: "That code expired. Create a new one on your computer.",
  invite_invalid: "That code is not right. Check it and try again.",
  invite_locked: "Too many wrong codes. Create a new one on your computer.",
  lease_expired: "The terminal session ended.",
  missing_part: "Part of the upload did not arrive. Try again.",
  model_unavailable: "That model is no longer available.",
  network: "Your computer could not be reached.",
  no_upstream: "This branch has no remote branch yet. Set one up on your computer.",
  not_confirmed: "This was not confirmed on your computer in time, so nothing changed.",
  not_a_repository: "This project is not a Git repository.",
  not_found: "This is no longer available.",
  not_text: "This file is not plain text, so it can not be edited here.",
  nothing_staged: "Nothing is staged to commit.",
  hidden_file_staged:
    "A file this phone can’t show, such as .env, is staged. Unstage it on your computer, then commit again.",
  out_of_scope: "That is outside the projects this phone can use.",
  owner_busy: "VibeGrid is busy on your computer. Try again in a moment.",
  owner_timeout: "VibeGrid did not answer in time on your computer.",
  owner_unavailable: "VibeGrid is not open on your computer.",
  pairing_busy: "Your computer is already pairing another phone.",
  preview_moved: "The preview changed on your computer. Approve it there again.",
  preview_unavailable: "The preview can not be captured right now.",
  project_missing: "The project folder is missing on your computer.",
  provider_unavailable: "That agent is not ready on your computer.",
  resource_unavailable: "That file is no longer available.",
  sequence_gap: "Some typing did not arrive. Reconnect the terminal.",
  shell_closed: "The terminal session ended.",
  shell_failed: "The terminal could not start on your computer.",
  stale_epoch: "VibeGrid restarted on your computer. Check the latest state and try again.",
  stale_revision: "This changed since you opened it. Check the latest version first.",
  steer_unsupported: "This agent can not take guidance while it works. Queue the message instead.",
  storage_full: "Your computer is low on space.",
  teammate_paused: "That teammate is paused.",
  throttled: "Too many attempts. Wait a moment.",
  timeout: "Your computer took too long to answer.",
  title_mismatch: "The name you typed does not match.",
  too_large: "This is larger than the phone can open.",
  too_many_transfers: "Two files are already uploading. Wait for one to finish.",
  truncated_file: "This file is too large to edit here.",
  type_mismatch: "That file is not what its name says it is.",
  unauthorized: "This phone needs to prove itself again.",
  unavailable: "Your computer can not do that right now.",
  unsupported: "That is not supported by this agent.",
  unsupported_type: "That kind of file can not be attached.",
  unsupported_version: "Update the app or VibeGrid on your computer to keep going.",
  write_failed: "The file could not be saved on your computer.",
}

export function explain(code: string | undefined, requestId?: string) {
  const sentence = code ? SENTENCES[code] : undefined
  if (sentence) return sentence
  return requestId ? `Something went wrong. Reference ${requestId.slice(0, 12)}.` : "Something went wrong."
}

export const describe = (error: unknown) => {
  const known = asApiError(error)
  return explain(known.code, known.requestId)
}

export const known = (code: string) => code in SENTENCES
