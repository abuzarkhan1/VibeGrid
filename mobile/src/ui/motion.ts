import { Easing, type WithSpringConfig, type WithTimingConfig } from "react-native-reanimated"

export const duration = {
  tap: 90,
  release: 120,
  quick: 160,
  theme: 320,
  standard: 220,
  emphasis: 320,
} as const

export const easing = {
  enter: Easing.bezier(0.16, 1, 0.3, 1),
  exit: Easing.bezier(0.4, 0, 1, 1),
  standard: Easing.bezier(0.2, 0, 0.2, 1),
}

export const spring: Record<"sheet" | "feedback" | "slide" | "pop", WithSpringConfig> = {
  sheet: { mass: 1, stiffness: 360, damping: 36, overshootClamping: true },
  feedback: { mass: 1, stiffness: 420, damping: 32 },
  pop: { mass: 1, stiffness: 420, damping: 15 },
  slide: { mass: 1, stiffness: 300, damping: 32 },
}

export const timing = (
  name: keyof typeof duration,
  reduced: boolean,
  curve: keyof typeof easing = "standard",
): WithTimingConfig => ({ duration: reduced ? 0 : duration[name], easing: easing[curve] })

export const travel = { setup: 12, detail: 24, press: 0.97, icon: 0.86 } as const

export function nearestDetent(position: number, velocity: number, detents: number[], closed: number) {
  "worklet"
  const projected = position + velocity * 0.12
  let best = closed
  for (const detent of detents) {
    if (Math.abs(detent - projected) < Math.abs(best - projected)) best = detent
  }
  return best
}
