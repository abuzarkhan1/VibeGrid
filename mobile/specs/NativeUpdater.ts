import { type CodegenTypes, type TurboModule, TurboModuleRegistry } from "react-native"

export interface Spec extends TurboModule {
  download(url: string, sha256: string, bytes: number, versionCode: number): Promise<void>
  stop(): void
  ready(sha256: string, bytes: number): Promise<boolean>
  clear(): Promise<void>
  canInstall(): Promise<boolean>
  allow(): Promise<void>
  install(sha256: string, versionCode: number): Promise<void>
  readonly onProgress: CodegenTypes.EventEmitter<number>
  readonly onOutcome: CodegenTypes.EventEmitter<string>
}

export default TurboModuleRegistry.getEnforcing<Spec>("Updater")
