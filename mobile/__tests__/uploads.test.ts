import { fromBase64, toBase64 } from "../src/api/encoding"
import { refusal, Uploads } from "../src/api/uploads"
import type { Picked } from "../src/app/ports"
import { session, until } from "./support/session"

const file = (change: Partial<Picked> = {}): Picked => ({
  id: "one",
  name: "a.png",
  mimeType: "image/png",
  size: 600000,
  width: 1,
  height: 1,
  thumbnail: "",
  ...change,
})
const limits = { attachments: 4, fileBytes: 10485760, turnBytes: 20971520 }

test("sends every part once and ends with a resource", async () => {
  const it = session()
  const sizes: number[] = []
  const put = it.client.put.bind(it.client)
  it.client.put = async (path, body, headers, signal) => {
    sizes.push(body.length)
    return put(path, body, headers, signal)
  }
  const bytes = new Uint8Array(600000)
  const picker = {
    ...it.ports.picker,
    read: async (_: string, offset: number, length: number) =>
      toBase64(bytes.subarray(offset, offset + length)),
  }
  const uploads = new Uploads(it.client, picker)
  uploads.add("s", "p-shop", [file()])
  await until(() => uploads.of("s")[0]?.state === "ready")
  expect(sizes).toEqual([262144, 262144, 75712])
  expect(uploads.of("s")[0]).toMatchObject({ resourceId: "res-up-1", sent: 600000 })
  expect(fromBase64("").length).toBe(0)
})

test("a failure is kept, can be retried and can be removed", async () => {
  const it = session()
  const uploads = new Uploads(it.client, it.ports.picker)
  it.host.offline = true
  uploads.add("s", "p-shop", [file()])
  await until(() => uploads.of("s")[0]?.state === "failed")
  it.host.offline = false
  uploads.retry("one")
  await until(() => uploads.of("s")[0]?.state === "ready")
  uploads.remove("one")
  expect(uploads.of("s")).toEqual([])
})

test("limits are explained before anything is sent", () => {
  expect(refusal(file({ mimeType: "application/zip" }), [], limits)).toMatch(/can not be attached/)
  expect(refusal(file({ size: 0 }), [], limits)).toMatch(/empty/)
  expect(refusal(file({ size: 11 * 1024 * 1024 }), [], limits)).toMatch(/larger than 10 MB/)
  expect(refusal(file(), [], limits)).toBeNull()
  const big = {
    id: "x",
    draftKey: "s",
    projectId: "p",
    file: file({ size: 10485760 }),
    state: "ready",
    sent: 0,
  } as const
  expect(refusal(file({ size: 10485760 }), [big, big], limits)).toMatch(/add up to 20 MB/)
})
