import { createStore, type StoreApi } from "zustand/vanilla"
import type { Picked, Picker } from "../app/ports"
import { check, type HostClient } from "./client"
import { digest, digester, fromBase64, toHex } from "./encoding"
import { asApiError } from "./errors"

export type UploadState = "waiting" | "uploading" | "ready" | "failed" | "cancelled"
export type Upload = {
  id: string
  draftKey: string
  projectId: string
  file: Picked
  state: UploadState
  sent: number
  resourceId?: string
  code?: string
}

export type Limits = { attachments: number; fileBytes: number; turnBytes: number }

const TYPES = /^(image\/(png|jpeg|webp|gif)|text\/|application\/(pdf|json|xml|x-yaml|toml))/

export function refusal(file: Picked, current: Upload[], limits: Limits) {
  const kept = current.filter(item => item.state !== "cancelled")
  if (kept.length >= limits.attachments) return `You can attach up to ${limits.attachments} files.`
  if (!TYPES.test(file.mimeType)) return `${file.name} is a type that can not be attached.`
  if (file.size === 0) return `${file.name} is empty.`
  if (file.size > limits.fileBytes) return `${file.name} is larger than ${megabytes(limits.fileBytes)}.`
  const total = kept.reduce((sum, item) => sum + item.file.size, file.size)
  return total > limits.turnBytes ? `Attachments can add up to ${megabytes(limits.turnBytes)}.` : null
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`

const CONCURRENT = 2

export class Uploads {
  readonly store: StoreApi<{ uploads: Upload[] }> = createStore(() => ({ uploads: [] as Upload[] }))
  private readonly running = new Map<string, AbortController>()

  constructor(private readonly client: HostClient, private readonly picker: Picker) {}

  of = (draftKey: string) => this.store.getState().uploads.filter(item => item.draftKey === draftKey)

  private patch(id: string, change: Partial<Upload>) {
    this.store.setState(({ uploads }) => ({
      uploads: uploads.map(item => (item.id === id ? { ...item, ...change } : item)),
    }))
  }

  add(draftKey: string, projectId: string, files: Picked[]) {
    const added = files.map(
      (file): Upload => ({ id: file.id, draftKey, projectId, file, state: "waiting", sent: 0 }),
    )
    this.store.setState(({ uploads }) => ({ uploads: [...uploads, ...added] }))
    this.pump()
  }

  retry(id: string) {
    const upload = this.store.getState().uploads.find(item => item.id === id)
    if (upload?.state !== "failed") return
    this.patch(id, { state: "waiting", sent: 0, code: undefined })
    this.pump()
  }

  remove(id: string) {
    this.running.get(id)?.abort()
    this.store.setState(({ uploads }) => ({ uploads: uploads.filter(item => item.id !== id) }))
    void this.picker.release(id).catch(() => undefined)
    this.pump()
  }

  clear(draftKey?: string) {
    for (const item of this.store.getState().uploads) {
      if (!draftKey || item.draftKey === draftKey) this.remove(item.id)
    }
  }

  private pump() {
    for (const item of this.store.getState().uploads) {
      if (this.running.size >= CONCURRENT) return
      if (item.state === "waiting" && !this.running.has(item.id)) void this.transfer(item)
    }
  }

  private async transfer(upload: Upload) {
    const life = new AbortController()
    this.running.set(upload.id, life)
    this.patch(upload.id, { state: "uploading" })
    const { file, projectId } = upload
    let slotId: string | null = null
    try {
      const slot = check(
        "UploadSlot",
        await this.client.post(
          "/uploads",
          { projectId, name: file.name, mimeType: file.mimeType, size: file.size },
          life.signal,
        ),
      )
      slotId = slot.uploadId
      const whole = digester()
      for (let index = 0; index < slot.parts; index += 1) {
        if (life.signal.aborted) throw new Error("aborted")
        const part = fromBase64(await this.picker.read(file.id, index * slot.partSize, slot.partSize))
        whole.update(part)
        const headers = { "x-content-sha256": digest(part) }
        const path = `/uploads/${slot.uploadId}/parts/${index}`
        try {
          await this.client.put(path, part, headers, life.signal)
        } catch (error) {
          const { kind } = asApiError(error)
          if (life.signal.aborted || (kind !== "network" && kind !== "timeout")) throw error
          await this.client.put(path, part, headers, life.signal)
        }
        this.patch(upload.id, { sent: Math.min(file.size, (index + 1) * slot.partSize) })
      }
      const resource = check(
        "Resource",
        await this.client.post(
          `/uploads/${slot.uploadId}/finish`,
          { sha256: toHex(whole.digest()) },
          life.signal,
        ),
      )
      this.patch(upload.id, { state: "ready", resourceId: resource.resourceId, sent: file.size })
    } catch (error) {
      if (slotId) void this.client.remove(`/uploads/${slotId}`).catch(() => undefined)
      this.patch(upload.id, {
        state: life.signal.aborted ? "cancelled" : "failed",
        code: asApiError(error).code,
      })
    } finally {
      this.running.delete(upload.id)
      this.pump()
    }
  }
}
