import { type CodegenTypes, type TurboModule, TurboModuleRegistry } from "react-native"

export type Network = { online: boolean; metered: boolean; vpn: boolean; id: string }
export type Probe = { dns: boolean; tcp: boolean; tls: boolean; detail: string }
export type Hinge = { left: number; top: number; right: number; bottom: number; separating: boolean }
export type SystemColors = { accent: string; accentLight: string; neutral: string; neutralLight: string }

export interface Spec extends TurboModule {
  getConstants(): {
    flavor: string
    applicationId: string
    versionName: string
    versionCode: number
    sdk: number
    model: string
    fingerprint: string
    scenario: string
  }
  uuid(): string
  network(): Promise<Network>
  probe(host: string, port: number): Promise<Probe>
  tailscaleInstalled(): Promise<boolean>
  haptic(kind: string): void
  systemColors(): Promise<SystemColors | null>
  powerSaver(): Promise<boolean>
  setBars(light: boolean): void
  readonly holdKeys: (on: boolean) => void
  updateGlance(waiting: number, syncedAt: number): void
  clearGlance(): void
  launchLink(): Promise<string | null>
  readonly onNetwork: CodegenTypes.EventEmitter<Network>
  readonly onHinge: CodegenTypes.EventEmitter<Hinge>
  readonly onShortcut: CodegenTypes.EventEmitter<string>
  readonly onMemory: CodegenTypes.EventEmitter<string>
}

export default TurboModuleRegistry.getEnforcing<Spec>("Device")
