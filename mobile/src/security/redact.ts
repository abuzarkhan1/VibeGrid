const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[hidden key]"],
  [/\b(sk|pk|rk)[-_](live|test|ant|proj)?[-_A-Za-z0-9]{16,}/g, "[hidden key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[hidden token]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[hidden token]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[hidden key]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "[hidden token]"],
  [/\b(authorization\s*:\s*bearer\s+)\S+/gi, "$1[hidden token]"],
  [/((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, "$1[hidden]"],
]

export const redact = (text: string) =>
  PATTERNS.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text)
