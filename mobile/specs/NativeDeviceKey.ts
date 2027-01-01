import { type TurboModule, TurboModuleRegistry } from "react-native"

export type PublicKey = { x: string; y: string; hardware: boolean }

export interface Spec extends TurboModule {
  create(alias: string): Promise<PublicKey>
  sign(alias: string, message: string): Promise<string>
  exists(alias: string): Promise<boolean>
  remove(alias: string): Promise<void>
}

export default TurboModuleRegistry.getEnforcing<Spec>("DeviceKey")
