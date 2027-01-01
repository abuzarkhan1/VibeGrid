import assert from "node:assert/strict"
import test from "node:test"
import { RELEASES } from "../src/app/releases.ts"
import { describe, parseTag, PERMISSIONS, problems, readBadging, readFingerprint } from "./release.mjs"

const badging = `package: name='com.vibegrid.mobile' versionCode='10099' versionName='0.1.0' platformBuildVersionName='17'
minSdkVersion:'29'
targetSdkVersion:'37'
uses-permission: name='android.permission.INTERNET'
`
const print = "AB".repeat(32).match(/../g).join(":")
const wanted = parseTag("android-v0.1.0", "0.1.0")

test("version codes always rise", () => {
  const codes = [
    ["android-v0.1.0-beta.1", "0.1.0"],
    ["android-v0.1.0-beta.12", "0.1.0"],
    ["android-v0.1.0", "0.1.0"],
    ["android-v0.1.1-beta.1", "0.1.1"],
    ["android-v0.2.0", "0.2.0"],
    ["android-v1.0.0", "1.0.0"],
  ].map(([tag, version]) => parseTag(tag, version).code)
  assert.deepEqual(
    codes,
    [...codes].sort((a, b) => a - b),
  )
  assert.equal(new Set(codes).size, codes.length)
})

test("a tag must match the package version", () => {
  assert.throws(() => parseTag("android-v0.2.0", "0.1.0"))
  assert.throws(() => parseTag("v0.1.0", "0.1.0"))
  assert.throws(() => parseTag("android-v0.1.0-rc.1", "0.1.0"))
  assert.throws(() => parseTag("android-v0.1.0-beta.99", "0.1.0"))
})

test("a correct APK passes", () => {
  const signed = `Signer #1 certificate SHA-256 digest: ${"ab".repeat(32)}\n`
  assert.equal(readFingerprint(signed), print)
  assert.deepEqual(problems(readBadging(badging), wanted, print, print), [])
})

test("the release record has everything the website and the app check", () => {
  const record = describe(readBadging(badging), wanted, print, Buffer.from("apk"), RELEASES)
  assert.deepEqual(Object.keys(record), [
    "applicationId",
    "version",
    "versionCode",
    "sha256",
    "bytes",
    "fingerprint",
    "minimumAndroid",
    "minimumSdk",
    "minimumDesktop",
    "notes",
  ])
  assert.equal(record.versionCode, 10099)
  assert.equal(record.bytes, 3)
  assert.equal(record.minimumSdk, 29)
  assert.match(record.minimumDesktop, /^\d+\.\d+\.\d+$/)
  assert.ok(record.notes.length)
  assert.throws(() =>
    describe(readBadging(badging), { ...wanted, base: "9.9.9" }, print, Buffer.from(""), RELEASES),
  )
})

test("a wrong APK is refused", () => {
  const cases = [
    [badging.replace("mobile'", "mobile.fixture'"), print, print],
    [badging.replace("10099", "1"), print, print],
    [`${badging}application-debuggable\n`, print, print],
    [`${badging}uses-permission: name='android.permission.READ_CONTACTS'\n`, print, print],
    [badging, print, ""],
    [badging, print, "00"],
  ]
  for (const [text, found, expected] of cases)
    assert.equal(problems(readBadging(text), wanted, found, expected).length, 1)
  assert.ok(!PERMISSIONS.includes("android.permission.BIND_VPN_SERVICE"))
})
