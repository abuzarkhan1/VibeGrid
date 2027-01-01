import { Linking, PermissionsAndroid, Platform } from "react-native"
import NativeAlerts from "../../specs/NativeAlerts"
import NativeDevice from "../../specs/NativeDevice"
import NativeDeviceKey from "../../specs/NativeDeviceKey"
import NativeGuard from "../../specs/NativeGuard"
import NativePicker from "../../specs/NativePicker"
import NativeUpdater from "../../specs/NativeUpdater"
import NativeVault from "../../specs/NativeVault"
import NativeVoice from "../../specs/NativeVoice"
import { fetchHttp } from "../api/http"
import type { AuthResult, Build, Ports, VoiceEvent } from "../app/ports"

const constants = NativeDevice.getConstants()
const flavors = ["fixture", "beta", "production"] as const
const build: Build = {
  ...constants,
  flavor: flavors.find(name => name === constants.flavor) ?? "production",
}

const alias = (hostId: string) => `vibegrid.${build.flavor}.${hostId}`
const results: AuthResult[] = ["ok", "cancelled", "locked_out", "unavailable"]

async function ask(name: "CAMERA" | "RECORD_AUDIO" | "POST_NOTIFICATIONS") {
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS[name])
  if (result === PermissionsAndroid.RESULTS.GRANTED) return "granted"
  return result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? "blocked" : "denied"
}

const drop = (subscription: { remove(): void }) => () => subscription.remove()

export const nativePorts: Ports = {
  clock: { now: () => Date.now() },
  http: fetchHttp,
  keys: {
    create: hostId => NativeDeviceKey.create(alias(hostId)),
    sign: (hostId, message) => NativeDeviceKey.sign(alias(hostId), message),
    exists: hostId => NativeDeviceKey.exists(alias(hostId)),
    remove: hostId => NativeDeviceKey.remove(alias(hostId)),
  },
  vault: {
    read: name => NativeVault.read(name),
    write: (name, value) => NativeVault.write(name, value),
    remove: name => NativeVault.remove(name),
    names: prefix => NativeVault.names(prefix),
    size: prefix => NativeVault.size(prefix),
  },
  guard: {
    support: () => NativeGuard.support(),
    authenticate: async (title, reason) => {
      const result = await NativeGuard.authenticate(title, reason)
      return results.find(name => name === result) ?? "cancelled"
    },
    setProtected: on => NativeGuard.setProtected(on),
    integrity: () => NativeGuard.integrity(),
    copy: (text, sensitive) => NativeGuard.copy(text, sensitive),
    clearCopy: id => NativeGuard.clearCopy(id),
    paste: () => NativeGuard.paste(),
  },
  device: {
    build,
    network: () => NativeDevice.network(),
    onNetwork: fn => drop(NativeDevice.onNetwork(fn)),
    onHinge: fn => drop(NativeDevice.onHinge(fn)),
    onShortcut: fn => drop(NativeDevice.onShortcut(fn)),
    onMemory: fn => drop(NativeDevice.onMemory(() => fn())),
    probe: (host, port) => NativeDevice.probe(host, port),
    tailscaleInstalled: () => NativeDevice.tailscaleInstalled(),
    haptic: kind => NativeDevice.haptic(kind),
    systemColors: () => NativeDevice.systemColors(),
    powerSaver: () => NativeDevice.powerSaver(),
    setBars: light => NativeDevice.setBars(light),
    updateGlance: (waiting, syncedAt) => NativeDevice.updateGlance(waiting, syncedAt),
    holdKeys: on => NativeDevice.holdKeys(on),
    clearGlance: () => NativeDevice.clearGlance(),
    launchLink: () => NativeDevice.launchLink(),
    onLink: fn => drop(Linking.addEventListener("url", event => fn(event.url))),
    open: async url => {
      await Linking.openURL(url)
    },
  },
  picker: {
    photos: limit => NativePicker.photos(limit),
    files: limit => NativePicker.files(limit),
    camera: () => NativePicker.camera(),
    read: (id, offset, length) => NativePicker.read(id, offset, length),
    release: id => NativePicker.release(id),
    releaseAll: () => NativePicker.releaseAll(),
    size: () => NativePicker.size(),
    takeShared: () => NativePicker.takeShared(),
    onShared: fn => drop(NativePicker.onShared(() => fn())),
    save: (name, mimeType, text) => NativePicker.save(name, mimeType, text),
    share: (name, mimeType, text) => NativePicker.share(name, mimeType, text),
  },
  voice: {
    onDevice: () => NativeVoice.onDevice(),
    start: locale => NativeVoice.start(locale),
    stop: () => NativeVoice.stop(),
    cancel: () => NativeVoice.cancel(),
    subscribe: fn => drop(NativeVoice.onVoice(event => fn(event as VoiceEvent))),
  },
  alerts: {
    allowed: () => NativeAlerts.allowed(),
    request: async () =>
      typeof Platform.Version === "number" && Platform.Version >= 33
        ? (await ask("POST_NOTIFICATIONS")) === "granted"
        : NativeAlerts.allowed(),
    show: (channel, key, title, body, link) => NativeAlerts.show(channel, key, title, body, link),
    cancel: key => NativeAlerts.cancel(key),
    cancelAll: () => NativeAlerts.cancelAll(),
  },
  updater: {
    download: (url, sha256, bytes, versionCode) => NativeUpdater.download(url, sha256, bytes, versionCode),
    stop: () => NativeUpdater.stop(),
    ready: (sha256, bytes) => NativeUpdater.ready(sha256, bytes),
    clear: () => NativeUpdater.clear(),
    canInstall: () => NativeUpdater.canInstall(),
    allow: () => NativeUpdater.allow(),
    install: (sha256, versionCode) => NativeUpdater.install(sha256, versionCode),
    onProgress: fn => drop(NativeUpdater.onProgress(fn)),
    onOutcome: fn => drop(NativeUpdater.onOutcome(fn)),
  },
  openSettings: () => Linking.openSettings(),
  permit: permission => ask(permission === "camera" ? "CAMERA" : "RECORD_AUDIO"),
  uuid: () => NativeDevice.uuid(),
}
