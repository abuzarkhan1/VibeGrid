import { type CodegenTypes, type TurboModule, TurboModuleRegistry } from "react-native"

export type Picked = {
  id: string
  name: string
  mimeType: string
  size: number
  width: number
  height: number
  thumbnail: string
}
export type Shared = { text: string; files: Picked[] }

export interface Spec extends TurboModule {
  photos(limit: number): Promise<Picked[]>
  files(limit: number): Promise<Picked[]>
  camera(): Promise<Picked[]>
  read(id: string, offset: number, length: number): Promise<string>
  release(id: string): Promise<void>
  releaseAll(): Promise<void>
  size(): Promise<number>
  takeShared(): Promise<Shared | null>
  save(name: string, mimeType: string, text: string): Promise<boolean>
  share(name: string, mimeType: string, text: string): Promise<boolean>
  readonly onShared: CodegenTypes.EventEmitter<string>
}

export default TurboModuleRegistry.getEnforcing<Spec>("Picker")
