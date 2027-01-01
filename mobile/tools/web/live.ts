import { fetchHttp } from "../../src/api/http"
import { fromBase64, toBase64 } from "../../src/api/encoding"
import { FEED } from "../../src/app/updates"
import type { Picked, Ports } from "../../src/app/ports"
import { fakePorts } from "../../src/dev/fakePorts"

const AREA = "vibegrid-live:"
const url64 = (bytes: Uint8Array) =>
  toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/[=]/g, "")

function integer(bytes: Uint8Array) {
  let start = 0
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1
  const body = [...bytes.subarray(start)]
  if ((body[0] ?? 0) > 127) body.unshift(0)
  return [2, body.length, ...body]
}

const der = (raw: Uint8Array) => {
  const body = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))]
  return Uint8Array.from([48, body.length, ...body])
}

const photo =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

export function livePorts(gateway: string): Ports {
  const base = fakePorts({ paired: false })
  const storage = globalThis.localStorage
  const names = () =>
    Array.from({ length: storage.length }, (_, at) => storage.key(at) ?? "")
      .filter(key => key.startsWith(AREA))
      .map(key => key.slice(AREA.length))
  const files = new Map<string, Uint8Array>()
  const algorithm = { name: "ECDSA", namedCurve: "P-256" }
  const pick = (name: string, mimeType: string, bytes: Uint8Array): Picked => {
    const id = crypto.randomUUID()
    files.set(id, bytes)
    return { id, name, mimeType, size: bytes.length, width: 1, height: 1, thumbnail: "" }
  }
  return {
    ...base,
    clock: { now: () => Date.now() },
    uuid: () => crypto.randomUUID(),
    http: async request => {
      if (request.url === FEED) return base.http(request)
      const { origin } = new URL(request.url)
      const local = request.url.replace(origin, gateway)
      const reply = await fetchHttp({ ...request, url: local })
      return { ...reply, url: reply.url.replace(gateway, origin) }
    },
    vault: {
      read: async name => storage.getItem(AREA + name),
      write: async (name, value) => storage.setItem(AREA + name, value),
      remove: async name => storage.removeItem(AREA + name),
      names: async prefix => names().filter(name => name.startsWith(prefix)),
      size: async prefix =>
        names()
          .filter(name => name.startsWith(prefix))
          .reduce((sum, name) => sum + (storage.getItem(AREA + name)?.length ?? 0), 0),
    },
    keys: {
      create: async id => {
        const pair = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"])
        const secret = await crypto.subtle.exportKey("jwk", pair.privateKey)
        storage.setItem(`${AREA}key/${id}`, JSON.stringify(secret))
        return { x: secret.x ?? "", y: secret.y ?? "", hardware: false }
      },
      sign: async (id, message) => {
        const secret = JSON.parse(storage.getItem(`${AREA}key/${id}`) ?? "null")
        const key = await crypto.subtle.importKey("jwk", secret, algorithm, false, ["sign"])
        const text = new TextEncoder().encode(message)
        const raw = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text)
        return url64(der(new Uint8Array(raw)))
      },
      exists: async id => storage.getItem(`${AREA}key/${id}`) !== null,
      remove: async id => storage.removeItem(`${AREA}key/${id}`),
    },
    picker: {
      ...base.picker,
      photos: async () => [pick("cart-total.png", "image/png", fromBase64(photo))],
      files: async () => [
        pick("notes.md", "text/markdown", new TextEncoder().encode("# Notes\n\nCheck the cart total.\n")),
      ],
      camera: async () => [pick("Photo.png", "image/png", fromBase64(photo))],
      read: async (id, offset, length) =>
        toBase64((files.get(id) ?? new Uint8Array()).subarray(offset, offset + length)),
      release: async id => void files.delete(id),
    },
  }
}
