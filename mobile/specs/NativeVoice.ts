import { type CodegenTypes, type TurboModule, TurboModuleRegistry } from "react-native"

export type VoiceEvent = { kind: string; text: string }

export interface Spec extends TurboModule {
  onDevice(): Promise<boolean>
  start(locale: string): Promise<void>
  stop(): void
  cancel(): void
  readonly onVoice: CodegenTypes.EventEmitter<VoiceEvent>
}

export default TurboModuleRegistry.getEnforcing<Spec>("Voice")
