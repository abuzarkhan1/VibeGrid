export type Ink = string | null
export type Style = {
  front: Ink
  back: Ink
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  inverse: boolean
  hidden: boolean
  strike: boolean
}

export const PLAIN: Style = {
  front: null,
  back: null,
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
  hidden: false,
  strike: false,
}

export type Line = { chars: string[]; styles: Style[]; wrapped: boolean; stamp: number }
export type Run = { text: string; style: Style; cursor?: boolean }

const NAMED = [
  "#6B7280",
  "#EF4444",
  "#22A55B",
  "#C58A13",
  "#4F83F1",
  "#B45FD6",
  "#1C9CB5",
  "#9CA3AF",
  "#8B93A1",
  "#F87171",
  "#3CC97A",
  "#E3A92B",
  "#7AA5FF",
  "#D08BEA",
  "#43BFD6",
  "#D1D5DB",
]

const hex = (value: number) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0")
const rgb = (red: number, green: number, blue: number) =>
  `#${hex(red)}${hex(green)}${hex(blue)}`.toUpperCase()

export function indexed(index: number): Ink {
  if (!(index >= 0 && index <= 255)) return null
  if (index < 16) return NAMED[index] as string
  if (index >= 232) {
    const grey = 8 + (index - 232) * 10
    return rgb(grey, grey, grey)
  }
  const cube = index - 16
  const step = (value: number) => (value ? 55 + value * 40 : 0)
  return rgb(step(Math.floor(cube / 36)), step(Math.floor(cube / 6) % 6), step(cube % 6))
}

export function width(char: string) {
  const code = char.codePointAt(0) ?? 0
  if (code === 0x200d || (code >= 0x300 && code <= 0x36f) || (code >= 0xfe00 && code <= 0xfe0f)) return 0
  if (code >= 0x20d0 && code <= 0x20ff) return 0
  const wide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  return wide ? 2 : 1
}

const LINES: Record<string, string> = Object.fromEntries(
  [..."jklmnqtuvwxa`"].map((char, at) => [char, [..."┘┐┌└┼─├┤┴┬│▒◆"][at] as string]),
)

type Cursor = { x: number; y: number; style: Style; lines: boolean }
const HISTORY = 2000
const PARAMS = 256

export class Terminal {
  cols: number
  rows: number
  screen: Line[]
  history: Line[] = []
  cursor: Cursor = { x: 0, y: 0, style: PLAIN, lines: false }
  title = ""
  bracketed = false
  appKeys = false
  shown = true
  alternate = false
  private saved: Cursor | null = null
  private main: { screen: Line[]; cursor: Cursor } | null = null
  private top = 0
  private bottom: number
  private wrapNext = false
  private autowrap = true
  private insert = false
  private origin = false
  private state: "ground" | "escape" | "csi" | "osc" | "string" | "charset" = "ground"
  private buffer = ""
  private stamp = 1
  private replies = ""
  private tabs = new Set<number>()
  private previous = ""

  constructor(cols = 80, rows = 24) {
    this.cols = cols
    this.rows = rows
    this.bottom = rows - 1
    this.screen = Array.from({ length: rows }, () => this.blank())
    this.resetTabs()
  }

  private resetTabs() {
    this.tabs = new Set(Array.from({ length: Math.ceil(500 / 8) }, (_, at) => at * 8))
  }

  private blank(): Line {
    const style = this.cursor?.style.back ? { ...PLAIN, back: this.cursor.style.back } : PLAIN
    return {
      chars: Array.from({ length: this.cols }, () => " "),
      styles: Array.from({ length: this.cols }, () => style),
      wrapped: false,
      stamp: this.next(),
    }
  }

  private next() {
    this.stamp = (this.stamp ?? 0) + 1
    return this.stamp
  }

  private line(y = this.cursor.y) {
    const line = this.screen[y] as Line
    line.stamp = this.next()
    return line
  }

  takeReplies() {
    const { replies } = this
    this.replies = ""
    return replies
  }

  resize(cols: number, rows: number) {
    if (cols === this.cols && rows === this.rows) return
    const fit = (line: Line): Line => {
      const chars = line.chars.slice(0, cols)
      const styles = line.styles.slice(0, cols)
      while (chars.length < cols) {
        chars.push(" ")
        styles.push(PLAIN)
      }
      return { chars, styles, wrapped: line.wrapped, stamp: this.next() }
    }
    const shape = (lines: Line[], cursor: Cursor, keep: boolean) => {
      const next = lines.map(fit)
      while (next.length > rows) {
        if (cursor.y < next.length - 1) next.pop()
        else {
          const gone = next.shift() as Line
          if (keep) this.remember(gone)
          cursor.y -= 1
        }
      }
      cursor.x = Math.min(cursor.x, cols - 1)
      cursor.y = Math.max(0, Math.min(cursor.y, rows - 1))
      return next
    }
    this.cols = cols
    this.rows = rows
    this.screen = shape(this.screen, this.cursor, !this.alternate)
    while (this.screen.length < rows) this.screen.push(this.blank())
    if (this.main) {
      this.main.screen = shape(this.main.screen, this.main.cursor, true)
      while (this.main.screen.length < rows) this.main.screen.push(this.blank())
    }
    this.top = 0
    this.bottom = rows - 1
    this.wrapNext = false
  }

  private remember(line: Line) {
    this.history.push(line)
    if (this.history.length > HISTORY) this.history.splice(0, this.history.length - HISTORY)
  }

  private scrollUp(count = 1) {
    for (let at = 0; at < Math.min(count, this.rows); at += 1) {
      const [gone] = this.screen.splice(this.top, 1)
      if (gone && this.top === 0 && !this.alternate) this.remember(gone)
      this.screen.splice(this.bottom, 0, this.blank())
    }
  }

  private scrollDown(count = 1) {
    for (let at = 0; at < Math.min(count, this.rows); at += 1) {
      this.screen.splice(this.bottom, 1)
      this.screen.splice(this.top, 0, this.blank())
    }
  }

  private feed() {
    if (this.cursor.y === this.bottom) this.scrollUp()
    else if (this.cursor.y < this.rows - 1) this.cursor.y += 1
  }

  private put(raw: string) {
    const char = this.cursor.lines ? LINES[raw] ?? raw : raw
    const cells = width(char)
    if (!cells) {
      const line = this.line()
      const at = Math.max(0, this.cursor.x - (this.wrapNext ? 0 : 1))
      line.chars[at] = (line.chars[at] ?? "") + char
      return
    }
    if (this.wrapNext && this.autowrap) {
      this.line().wrapped = true
      this.cursor.x = 0
      this.feed()
    }
    this.wrapNext = false
    if (cells === 2 && this.cursor.x === this.cols - 1) {
      if (!this.autowrap) return
      this.cursor.x = 0
      this.feed()
    }
    const line = this.line()
    if (this.insert) {
      for (let at = 0; at < cells; at += 1) {
        line.chars.splice(this.cursor.x, 0, " ")
        line.styles.splice(this.cursor.x, 0, PLAIN)
        line.chars.pop()
        line.styles.pop()
      }
    }
    line.chars[this.cursor.x] = char
    line.styles[this.cursor.x] = this.cursor.style
    if (cells === 2) {
      line.chars[this.cursor.x + 1] = ""
      line.styles[this.cursor.x + 1] = this.cursor.style
    }
    this.previous = raw
    if (this.cursor.x + cells >= this.cols) {
      this.cursor.x = this.cols - 1
      this.wrapNext = true
    } else this.cursor.x += cells
  }

  write(text: string) {
    for (const char of text) this.step(char)
  }

  private step(char: string) {
    const code = char.codePointAt(0) as number
    if (this.state === "osc" || this.state === "string") {
      if (char === "\u0007" || char === "\u009c") this.finishString()
      else if (char === "\u001b") this.buffer += "\u001b"
      else if (this.buffer.endsWith("\u001b")) {
        this.buffer = this.buffer.slice(0, -1)
        this.finishString()
        if (char !== "\\") {
          this.state = "escape"
          this.step(char)
        }
      } else if (this.buffer.length < 4096) this.buffer += char
      return
    }
    if (code < 0x20 || code === 0x7f) {
      this.control(char)
      return
    }
    switch (this.state) {
      case "ground":
        this.put(char)
        return
      case "charset":
        if (this.buffer === "(") this.cursor.lines = char === "0"
        this.state = "ground"
        return
      case "escape":
        this.escape(char)
        return
      case "csi":
        if (code >= 0x40 && code <= 0x7e) {
          const body = this.buffer
          this.state = "ground"
          this.csi(body, char)
        } else if (this.buffer.length < PARAMS) this.buffer += char
    }
  }

  private finishString() {
    if (this.state === "osc") {
      const match = /^[02];(.*)$/s.exec(this.buffer)
      if (match) this.title = (match[1] ?? "").replace(/[^\x20-\uffff]/g, "").slice(0, 120)
    }
    this.state = "ground"
    this.buffer = ""
  }

  private control(char: string) {
    switch (char) {
      case "\u001b":
        this.state = "escape"
        this.buffer = ""
        return
      case "\u0018":
      case "\u001a":
        this.state = "ground"
        return
      case "\r":
        this.cursor.x = 0
        this.wrapNext = false
        return
      case "\n":
      case "\u000b":
      case "\u000c":
        this.feed()
        this.wrapNext = false
        return
      case "\b":
        if (this.cursor.x > 0) this.cursor.x -= 1
        this.wrapNext = false
        return
      case "\t": {
        let x = this.cursor.x + 1
        while (x < this.cols - 1 && !this.tabs.has(x)) x += 1
        this.cursor.x = Math.min(x, this.cols - 1)
      }
    }
  }

  private escape(char: string) {
    this.state = "ground"
    switch (char) {
      case "[":
        this.state = "csi"
        this.buffer = ""
        return
      case "]":
        this.state = "osc"
        this.buffer = ""
        return
      case "P":
      case "X":
      case "^":
      case "_":
        this.state = "string"
        this.buffer = ""
        return
      case "(":
      case ")":
      case "*":
      case "+":
      case "#":
      case "%":
        this.state = "charset"
        this.buffer = char
        return
      case "7":
        this.saved = { ...this.cursor }
        return
      case "8":
        if (this.saved) this.cursor = { ...this.saved }
        this.clamp()
        return
      case "D":
        this.feed()
        return
      case "E":
        this.cursor.x = 0
        this.feed()
        return
      case "H":
        this.tabs.add(this.cursor.x)
        return
      case "M":
        if (this.cursor.y === this.top) this.scrollDown()
        else if (this.cursor.y > 0) this.cursor.y -= 1
        return
      case "c":
        this.reset()
    }
  }

  reset() {
    const { cols, rows } = this
    this.cursor = { x: 0, y: 0, style: PLAIN, lines: false }
    this.screen = Array.from({ length: rows }, () => this.blank())
    this.cols = cols
    this.top = 0
    this.bottom = rows - 1
    this.saved = null
    this.main = null
    this.alternate = false
    this.bracketed = false
    this.appKeys = false
    this.shown = true
    this.autowrap = true
    this.insert = false
    this.origin = false
    this.wrapNext = false
    this.resetTabs()
  }

  private clamp() {
    this.cursor.x = Math.max(0, Math.min(this.cursor.x, this.cols - 1))
    this.cursor.y = Math.max(0, Math.min(this.cursor.y, this.rows - 1))
    this.wrapNext = false
  }

  private erase(y: number, from: number, to: number) {
    const line = this.line(y)
    const style = this.cursor.style.back ? { ...PLAIN, back: this.cursor.style.back } : PLAIN
    for (let x = Math.max(0, from); x < Math.min(to, this.cols); x += 1) {
      line.chars[x] = " "
      line.styles[x] = style
    }
    if (to >= this.cols) line.wrapped = false
  }

  private csi(body: string, final: string) {
    const mark = /^[<=>?]/.exec(body)?.[0] ?? ""
    const middle = /[ -/]+$/.exec(body)?.[0] ?? ""
    const raw = body.slice(mark.length, body.length - middle.length)
    const params = raw.split(/[;:]/).map(part => (part ? Number.parseInt(part, 10) || 0 : 0))
    const count = Math.max(1, Math.min(params[0] ?? 0, 10000))
    const { cursor } = this
    if (middle === "!" && final === "p") return this.reset()
    if (middle) return
    if (mark === "?") {
      if (final === "h" || final === "l") for (const mode of params) this.mode(mode, final === "h")
      return
    }
    if (mark) {
      if (mark === ">" && final === "c") this.replies += "\u001b[>0;0;0c"
      return
    }
    switch (final) {
      case "A":
        cursor.y = Math.max(cursor.y >= this.top ? this.top : 0, cursor.y - count)
        return this.clamp()
      case "B":
      case "e":
        cursor.y = Math.min(cursor.y <= this.bottom ? this.bottom : this.rows - 1, cursor.y + count)
        return this.clamp()
      case "C":
      case "a":
        cursor.x += count
        return this.clamp()
      case "D":
        cursor.x -= count
        return this.clamp()
      case "E":
        cursor.y += count
        cursor.x = 0
        return this.clamp()
      case "F":
        cursor.y -= count
        cursor.x = 0
        return this.clamp()
      case "G":
      case "`":
        cursor.x = count - 1
        return this.clamp()
      case "d":
        cursor.y = count - 1 + (this.origin ? this.top : 0)
        return this.clamp()
      case "H":
      case "f":
        cursor.y = count - 1 + (this.origin ? this.top : 0)
        cursor.x = Math.max(1, params[1] ?? 1) - 1
        return this.clamp()
      case "I":
        for (let at = 0; at < Math.min(count, this.cols); at += 1) this.control("\t")
        return
      case "J":
        this.wrapNext = false
        if (params[0] === 0) {
          this.erase(cursor.y, cursor.x, this.cols)
          for (let y = cursor.y + 1; y < this.rows; y += 1) this.erase(y, 0, this.cols)
        } else if (params[0] === 1) {
          for (let y = 0; y < cursor.y; y += 1) this.erase(y, 0, this.cols)
          this.erase(cursor.y, 0, cursor.x + 1)
        } else if (params[0] === 2) for (let y = 0; y < this.rows; y += 1) this.erase(y, 0, this.cols)
        else if (params[0] === 3) this.history = []
        return
      case "K":
        this.wrapNext = false
        if (params[0] === 0) this.erase(cursor.y, cursor.x, this.cols)
        else if (params[0] === 1) this.erase(cursor.y, 0, cursor.x + 1)
        else if (params[0] === 2) this.erase(cursor.y, 0, this.cols)
        return
      case "L":
      case "M": {
        if (cursor.y < this.top || cursor.y > this.bottom) return
        for (let at = 0; at < Math.min(count, this.rows); at += 1) {
          this.screen.splice(final === "L" ? this.bottom : cursor.y, 1)
          this.screen.splice(final === "L" ? cursor.y : this.bottom, 0, this.blank())
        }
        return
      }
      case "P":
      case "@": {
        const line = this.line()
        for (let at = 0; at < Math.min(count, this.cols - cursor.x); at += 1) {
          line.chars.splice(final === "P" ? cursor.x : this.cols - 1, 1)
          line.styles.splice(final === "P" ? cursor.x : this.cols - 1, 1)
          line.chars.splice(final === "P" ? this.cols - 1 : cursor.x, 0, " ")
          line.styles.splice(final === "P" ? this.cols - 1 : cursor.x, 0, PLAIN)
        }
        return
      }
      case "X":
        return this.erase(cursor.y, cursor.x, cursor.x + count)
      case "S":
        return this.scrollUp(count)
      case "T":
        return this.scrollDown(count)
      case "b":
        if (this.previous) for (let at = 0; at < Math.min(count, this.cols); at += 1) this.put(this.previous)
        return
      case "c":
        this.replies += "\u001b[?62;22c"
        return
      case "g":
        if (params[0] === 0) this.tabs.delete(cursor.x)
        else if (params[0] === 3) this.tabs.clear()
        return
      case "h":
      case "l":
        if (params.includes(4)) this.insert = final === "h"
        return
      case "m":
        return this.paint(raw)
      case "n":
        if (params[0] === 6) this.replies += `\u001b[${cursor.y + 1};${cursor.x + 1}R`
        else if (params[0] === 5) this.replies += "\u001b[0n"
        return
      case "r": {
        const top = Math.max(1, params[0] || 1) - 1
        const bottom = Math.min(this.rows, params[1] || this.rows) - 1
        if (top >= bottom) return
        this.top = top
        this.bottom = bottom
        cursor.x = 0
        cursor.y = this.origin ? top : 0
        this.wrapNext = false
        return
      }
      case "s":
        this.saved = { ...cursor }
        return
      case "u":
        if (this.saved) this.cursor = { ...this.saved }
        this.clamp()
    }
  }

  private mode(mode: number, on: boolean) {
    switch (mode) {
      case 1:
        this.appKeys = on
        return
      case 6:
        this.origin = on
        this.cursor.x = 0
        this.cursor.y = on ? this.top : 0
        return
      case 7:
        this.autowrap = on
        return
      case 25:
        this.shown = on
        return
      case 2004:
        this.bracketed = on
        return
      case 47:
      case 1047:
      case 1049:
        if (on === this.alternate) return
        if (on) {
          this.main = { screen: this.screen, cursor: { ...this.cursor } }
          this.alternate = true
          this.screen = Array.from({ length: this.rows }, () => this.blank())
        } else if (this.main) {
          this.screen = this.main.screen
          this.cursor = this.main.cursor
          this.main = null
          this.alternate = false
          for (const line of this.screen) line.stamp = this.next()
          this.clamp()
        }
        this.top = 0
        this.bottom = this.rows - 1
    }
  }

  private paint(raw: string) {
    const parts = raw
      .split(";")
      .map(part => part.split(":").map(value => (value ? Number.parseInt(value, 10) || 0 : 0)))
    let style: Style = { ...this.cursor.style }
    for (let at = 0; at < parts.length; at += 1) {
      const group = parts[at] as number[]
      const code = group[0] as number
      if (code === 38 || code === 48) {
        let ink: Ink = null
        if (group.length > 1) {
          if (group[1] === 5) ink = indexed(group[2] ?? -1)
          else if (group[1] === 2) {
            const [red = 0, green = 0, blue = 0] = group.slice(-3)
            ink = rgb(red, green, blue)
          }
        } else if (parts[at + 1]?.[0] === 5) {
          ink = indexed(parts[at + 2]?.[0] ?? -1)
          at += 2
        } else if (parts[at + 1]?.[0] === 2) {
          ink = rgb(parts[at + 2]?.[0] ?? 0, parts[at + 3]?.[0] ?? 0, parts[at + 4]?.[0] ?? 0)
          at += 4
        }
        if (code === 38) style.front = ink
        else style.back = ink
      } else if (code === 0) style = { ...PLAIN }
      else if (code === 1) style.bold = true
      else if (code === 2) style.dim = true
      else if (code === 3) style.italic = true
      else if (code === 4) style.underline = group[1] !== 0
      else if (code === 7) style.inverse = true
      else if (code === 8) style.hidden = true
      else if (code === 9) style.strike = true
      else if (code === 21 || code === 22) {
        style.bold = false
        style.dim = false
      } else if (code === 23) style.italic = false
      else if (code === 24) style.underline = false
      else if (code === 27) style.inverse = false
      else if (code === 28) style.hidden = false
      else if (code === 29) style.strike = false
      else if (code >= 30 && code <= 37) style.front = indexed(code - 30)
      else if (code === 39) style.front = null
      else if (code >= 40 && code <= 47) style.back = indexed(code - 40)
      else if (code === 49) style.back = null
      else if (code >= 90 && code <= 97) style.front = indexed(code - 82)
      else if (code >= 100 && code <= 107) style.back = indexed(code - 92)
    }
    this.cursor.style = style
  }

  lines(): Line[] {
    return this.alternate ? [...this.screen] : [...this.history, ...this.screen]
  }

  text() {
    const out: string[] = []
    let open = false
    for (const line of this.lines()) {
      const text = line.chars.join("")
      const value = line.wrapped ? text : text.replace(/\s+$/, "")
      if (open) out[out.length - 1] += value
      else out.push(value)
      open = line.wrapped
    }
    while (out.length && !out[out.length - 1]) out.pop()
    return out.join("\n")
  }
}

const same = (one: Style, two: Style) =>
  one === two ||
  (one.front === two.front &&
    one.back === two.back &&
    one.bold === two.bold &&
    one.dim === two.dim &&
    one.italic === two.italic &&
    one.underline === two.underline &&
    one.inverse === two.inverse &&
    one.hidden === two.hidden &&
    one.strike === two.strike)

export function runs(line: Line, cursorAt = -1): Run[] {
  let end = line.chars.length
  while (end > 0 && end - 1 !== cursorAt) {
    const style = line.styles[end - 1] as Style
    if (line.chars[end - 1] !== " " || style.back || style.inverse) break
    end -= 1
  }
  const out: Run[] = []
  for (let at = 0; at < end; at += 1) {
    const char = line.chars[at] as string
    const style = line.styles[at] as Style
    const last = out[out.length - 1]
    if (at === cursorAt) out.push({ text: char || " ", style, cursor: true })
    else if (last && !last.cursor && same(last.style, style)) last.text += char
    else out.push({ text: char, style })
  }
  return out
}
