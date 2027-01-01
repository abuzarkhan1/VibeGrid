import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

const TAG = /^android-v((0|[1-9]\d?)\.(0|[1-9]\d?)\.(0|[1-9]\d?))(?:-beta\.([1-9]\d?))?$/

export function parseTag(tag, packageVersion) {
  const match = TAG.exec(tag)
  if (!match) throw new Error(`Unsupported tag ${tag}. Use android-vX.Y.Z or android-vX.Y.Z-beta.N.`)
  const [, version, major, minor, patch, beta] = match
  if (version !== packageVersion)
    throw new Error(`Tag ${tag} does not match package.json version ${packageVersion}.`)
  if (beta === "99") throw new Error("Beta numbers stop at 98.")
  const code = ((Number(major) * 100 + Number(minor)) * 100 + Number(patch)) * 100 + Number(beta ?? 99)
  return { version: beta ? `${version}-beta.${beta}` : version, base: version, code, prerelease: !!beta }
}

export function readBadging(text) {
  const head = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(text)
  if (!head) throw new Error("The APK has no package line.")
  return {
    id: head[1],
    code: Number(head[2]),
    version: head[3],
    minSdk: Number(/^(?:minSdkVersion|sdkVersion):'(\d+)'/m.exec(text)?.[1]),
    targetSdk: Number(/^targetSdkVersion:'(\d+)'/m.exec(text)?.[1]),
    debuggable: /^application-debuggable/m.test(text),
    permissions: [...text.matchAll(/^uses-permission: name='([^']+)'/gm)].map(match => match[1]).sort(),
  }
}

export function readFingerprint(text) {
  const found = [...text.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g)].map(match => match[1])
  const unique = [...new Set(found)]
  if (unique.length !== 1) throw new Error(`Expected one signing certificate, found ${unique.length}.`)
  return unique[0].toUpperCase().match(/../g).join(":")
}

export const PERMISSIONS = [
  "android.permission.ACCESS_NETWORK_STATE",
  "android.permission.CAMERA",
  "android.permission.INTERNET",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.RECORD_AUDIO",
  "android.permission.REQUEST_INSTALL_PACKAGES",
  "android.permission.USE_BIOMETRIC",
  "android.permission.USE_FINGERPRINT",
  "android.permission.VIBRATE",
  "com.vibegrid.mobile.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
]

export function problems(apk, wanted, fingerprint, expected) {
  const found = []
  if (apk.id !== "com.vibegrid.mobile") found.push(`Wrong application ID ${apk.id}`)
  if (apk.code !== wanted.code) found.push(`Wrong versionCode ${apk.code}, expected ${wanted.code}`)
  if (apk.version !== wanted.base) found.push(`Wrong versionName ${apk.version}`)
  if (apk.minSdk !== 29 || apk.targetSdk !== 37) found.push("Wrong Android versions")
  if (apk.debuggable) found.push("The APK is debuggable")
  for (const name of apk.permissions)
    if (!PERMISSIONS.includes(name)) found.push(`Unexpected permission ${name}`)
  if (!expected) found.push("No expected signing fingerprint is set")
  else if (fingerprint !== expected) found.push("The signing certificate is not the release certificate")
  return found
}

export function describe(apk, wanted, fingerprint, bytes, releases) {
  const release = releases.find(item => item.version === wanted.base)
  if (!release) throw new Error(`Add the notes for ${wanted.base} to src/app/releases.ts.`)
  return {
    applicationId: apk.id,
    version: wanted.version,
    versionCode: wanted.code,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
    fingerprint,
    minimumAndroid: "10",
    minimumSdk: apk.minSdk,
    minimumDesktop: release.minimumDesktop,
    notes: release.points.map(point => point.text),
  }
}

const packageVersion = () =>
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version

async function main([command, ...args]) {
  if (command === "version") {
    const info = parseTag(args[0], packageVersion())
    const lines = Object.entries(info).map(([key, value]) => `${key}=${value}`)
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`)
    console.log(lines.join("\n"))
    return
  }
  if (command === "verify") {
    const [file, tag, output] = args
    const tools = `${process.env.ANDROID_HOME}/build-tools/37.0.0`
    const run = (name, options) =>
      execFileSync(`${tools}/${name}`, options, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    const fingerprint = readFingerprint(run("apksigner", ["verify", "--verbose", "--print-certs", file]))
    const wanted = parseTag(tag, packageVersion())
    const apk = readBadging(run("aapt2", ["dump", "badging", file]))
    const found = problems(apk, wanted, fingerprint, process.env.VIBEGRID_FINGERPRINT)
    if (found.length) throw new Error(found.join("\n"))
    const bytes = readFileSync(file)
    const { RELEASES } = await import("../src/app/releases.ts")
    const record = describe(apk, wanted, fingerprint, bytes, RELEASES)
    if (bytes.length > 100 * 1024 * 1024) throw new Error("The APK is larger than 100 MiB.")
    writeFileSync(output, `${JSON.stringify(record, null, 2)}\n`)
    console.log(JSON.stringify(record, null, 2))
    return
  }
  throw new Error("Use version <tag> or verify <apk> <tag> <output>")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2))
