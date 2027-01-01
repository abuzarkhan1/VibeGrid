import { sha256 } from "@noble/hashes/sha2.js"

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const VALUES = new Uint8Array(128).fill(255)
for (let at = 0; at < DIGITS.length; at += 1) VALUES[DIGITS.charCodeAt(at)] = at

export function toBase64(bytes: Uint8Array) {
  let out = ""
  for (let at = 0; at < bytes.length; at += 3) {
    const [one = 0, two = 0, three = 0] = [bytes[at], bytes[at + 1], bytes[at + 2]]
    const group = (one << 16) | (two << 8) | three
    out += DIGITS.charAt((group >> 18) & 63) + DIGITS.charAt((group >> 12) & 63)
    out += at + 1 < bytes.length ? DIGITS.charAt((group >> 6) & 63) : "="
    out += at + 2 < bytes.length ? DIGITS.charAt(group & 63) : "="
  }
  return out
}

export function fromBase64(text: string) {
  const clean = text.replace(/[=\s]+/g, "")
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let held = 0
  let bits = 0
  let at = 0
  for (let index = 0; index < clean.length; index += 1) {
    const value = VALUES[clean.charCodeAt(index)] ?? 255
    if (value === 255) throw new Error("bad base64")
    held = (held << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[at] = (held >> bits) & 255
      at += 1
    }
  }
  return out
}

export const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("")

export function utf8(text: string) {
  const encoded = unescape(encodeURIComponent(text))
  return Uint8Array.from(encoded, letter => letter.charCodeAt(0))
}

export const byteLength = (text: string) => {
  let size = 0
  for (const letter of text) {
    const code = letter.codePointAt(0) ?? 0
    size += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return size
}

export class Utf8Decoder {
  private held: number[] = []

  push(bytes: Uint8Array) {
    const input = this.held.length ? Uint8Array.from([...this.held, ...bytes]) : bytes
    this.held = []
    let out = ""
    let at = 0
    while (at < input.length) {
      const lead = input[at] as number
      const size =
        lead < 0x80
          ? 1
          : lead >= 0xc2 && lead < 0xe0
          ? 2
          : lead >= 0xe0 && lead < 0xf0
          ? 3
          : lead >= 0xf0 && lead < 0xf5
          ? 4
          : 0
      if (size === 0) {
        out += "\uFFFD"
        at += 1
        continue
      }
      let good = 1
      while (good < size && at + good < input.length && ((input[at + good] as number) & 0xc0) === 0x80)
        good += 1
      if (good < size && at + good >= input.length) {
        this.held = [...input.subarray(at)]
        break
      }
      if (good < size) {
        out += "\uFFFD"
        at += good
        continue
      }
      let code = size === 1 ? lead : lead & (0xff >> (size + 1))
      for (let step = 1; step < size; step += 1) code = (code << 6) | ((input[at + step] as number) & 0x3f)
      out += code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? "\uFFFD" : String.fromCodePoint(code)
      at += size
    }
    return out
  }
}

export const digest = (bytes: Uint8Array) => toHex(sha256(bytes))
export const digester = () => sha256.create()
