export type Frame = { x: number; y: number; width: number; height: number }

const FRESH = 1500
let source: { frame: Frame; at: number } | null = null

export const expandFrom = (frame: Frame, at: number) => {
  source = frame.width > 0 && frame.height > 0 ? { frame, at } : null
}

export const takeSource = (now: number): Frame | null => {
  const held = source
  source = null
  return held && now - held.at < FRESH ? held.frame : null
}

export function startingPose(from: Frame, to: Frame) {
  return {
    x: from.x + from.width / 2 - (to.x + to.width / 2),
    y: from.y + from.height / 2 - (to.y + to.height / 2),
    scale: Math.max(0.05, Math.min(1, from.width / to.width, from.height / to.height)),
  }
}
