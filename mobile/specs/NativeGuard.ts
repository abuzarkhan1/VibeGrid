import { type TurboModule, TurboModuleRegistry } from "react-native"

export type LockSupport = { secure: boolean; biometric: boolean }

export interface Spec extends TurboModule {
  support(): Promise<LockSupport>
  authenticate(title: string, reason: string): Promise<string>
  setProtected(on: boolean): void
  integrity(): Promise<string[]>
  copy(text: string, sensitive: boolean): Promise<string>
  clearCopy(id: string): Promise<boolean>
  paste(): Promise<string>
}

export default TurboModuleRegistry.getEnforcing<Spec>("Guard")
