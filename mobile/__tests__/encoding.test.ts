import { byteLength, digest, fromBase64, toBase64, Utf8Decoder, utf8 } from "../src/api/encoding"

test("base64 matches the platform", () => {
  for (const size of [0, 1, 2, 3, 255, 1000]) {
    const bytes = Uint8Array.from({ length: size }, (_, at) => (at * 37) % 256)
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"))
    expect([...fromBase64(toBase64(bytes))]).toEqual([...bytes])
  }
  expect(() => fromBase64("a*b=")).toThrow()
})

test("digest of a known value", () => {
  expect(digest(utf8("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
})

test("text split across chunks decodes without damage", () => {
  const text = "héllo 日本語 🚀 end"
  const bytes = utf8(text)
  expect([...bytes]).toEqual([...Buffer.from(text)])
  expect(byteLength(text)).toBe(bytes.length)
  for (let cut = 0; cut <= bytes.length; cut += 1) {
    const decoder = new Utf8Decoder()
    expect(decoder.push(bytes.subarray(0, cut)) + decoder.push(bytes.subarray(cut))).toBe(text)
  }
})

test("bad bytes become a replacement mark and never stall", () => {
  const decoder = new Utf8Decoder()
  expect(decoder.push(Uint8Array.from([0x41, 0xff, 0x42, 0xc3, 0x28, 0xed, 0xa0, 0x80]))).toBe(
    "A\uFFFDB\uFFFD(\uFFFD",
  )
})
