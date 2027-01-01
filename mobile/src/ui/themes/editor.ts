import { isHex } from "../color"
import { contrastIssues, type Palette, parsePalette } from "../tokens"
import type { StoredTheme } from "./presets"

export type EditorState = { initial: StoredTheme; current: StoredTheme; past: StoredTheme[] }

export type EditorEvent =
  | { kind: "color"; key: keyof Palette; value: string }
  | { kind: "name"; value: string }
  | { kind: "undo" }
  | { kind: "reset" }

export const openEditor = (entry: StoredTheme): EditorState => ({ initial: entry, current: entry, past: [] })

export function edit(state: EditorState, event: EditorEvent): EditorState {
  const advance = (current: StoredTheme): EditorState => ({
    ...state,
    current,
    past: [...state.past, state.current].slice(-50),
  })
  switch (event.kind) {
    case "color": {
      const value = event.value.trim().toUpperCase()
      if (!isHex(value) || state.current.palette[event.key] === value) return state
      return advance({ ...state.current, palette: { ...state.current.palette, [event.key]: value } })
    }
    case "name":
      return advance({ ...state.current, name: event.value.slice(0, 40) })
    case "undo": {
      const last = state.past.at(-1)
      return last ? { ...state, current: last, past: state.past.slice(0, -1) } : state
    }
    case "reset":
      return state.past.length ? advance(state.initial) : state
  }
}

export const dirty = (state: EditorState) => JSON.stringify(state.current) !== JSON.stringify(state.initial)

export function saveProblem(entry: StoredTheme) {
  if (!entry.name.trim()) return "Give the theme a name."
  if (!parsePalette(entry.palette)) return "One of the colors is not a six digit value."
  const [issue] = contrastIssues(entry.palette)
  return issue ? `${issue.label} is hard to read. It needs more contrast.` : null
}

export const exported = (entry: StoredTheme) =>
  JSON.stringify({ version: 1, name: entry.name, dark: entry.dark, colors: entry.palette }, null, 2)
