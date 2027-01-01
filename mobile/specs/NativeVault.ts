import { type TurboModule, TurboModuleRegistry } from "react-native"

export interface Spec extends TurboModule {
  read(name: string): Promise<string | null>
  write(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
  names(prefix: string): Promise<string[]>
  size(prefix: string): Promise<number>
}

export default TurboModuleRegistry.getEnforcing<Spec>("Vault")
