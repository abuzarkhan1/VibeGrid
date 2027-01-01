import { type TurboModule, TurboModuleRegistry } from "react-native"

export interface Spec extends TurboModule {
  allowed(): Promise<boolean>
  show(channel: string, key: string, title: string, body: string, link: string): Promise<boolean>
  cancel(key: string): void
  cancelAll(): void
}

export default TurboModuleRegistry.getEnforcing<Spec>("Alerts")
