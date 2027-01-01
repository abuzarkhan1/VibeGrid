import type { Guard } from "../app/ports"

export const CLIP_LIFE = 60000

export class Clipboard {
  private timer: ReturnType<typeof setTimeout> | null = null
  private current: string | null = null

  constructor(private readonly guard: Guard, private readonly expire: () => boolean) {}

  async copy(text: string, sensitive = true) {
    const id = await this.guard.copy(text, sensitive)
    this.current = id
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.expire()) this.timer = setTimeout(() => void this.clear(id), CLIP_LIFE)
  }

  async clear(id = this.current) {
    if (!id || id !== this.current) return false
    this.current = null
    return this.guard.clearCopy(id)
  }

  paste = () => this.guard.paste()
}
