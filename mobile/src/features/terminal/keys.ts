export type Special =
  | "escape"
  | "tab"
  | "up"
  | "down"
  | "left"
  | "right"
  | "enter"
  | "backspace"
  | "home"
  | "end"
  | "pageUp"
  | "pageDown"

const ARROWS = { up: "A", down: "B", right: "C", left: "D", home: "H", end: "F" } as const

export function special(key: Special, appKeys: boolean) {
  switch (key) {
    case "escape":
      return "\u001b"
    case "tab":
      return "\t"
    case "enter":
      return "\r"
    case "backspace":
      return "\u007f"
    case "pageUp":
      return "\u001b[5~"
    case "pageDown":
      return "\u001b[6~"
    default:
      return `\u001b${appKeys ? "O" : "["}${ARROWS[key]}`
  }
}

export function control(char: string) {
  const code = char.toUpperCase().charCodeAt(0)
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64)
  return char === " " ? "\u0000" : char === "?" ? "\u007f" : char
}

export const pasteText = (text: string, bracketed: boolean) => {
  const clean = text
    .replace(/\r\n|\n/g, "\r")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0080-\u009f]/g, "")
  return bracketed ? `\u001b[200~${clean}\u001b[201~` : clean
}

export const multiline = (text: string) => /[\r\n]/.test(text.trim())
export const lineCount = (text: string) => text.trim().split(/\r\n|\r|\n/).length
