export type Rgb = [number, number, number]

const HEX = /^#[0-9A-Fa-f]{6}$/
export const isHex = (value: unknown): value is string => typeof value === "string" && HEX.test(value)

export function rgb(hex: string): Rgb {
  return [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as Rgb
}

export const hex = (color: Rgb) =>
  `#${color
    .map(value =>
      Math.round(Math.min(255, Math.max(0, value)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`

export function luminance(color: string) {
  const [red, green, blue] = rgb(color).map(value => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

export function contrast(one: string, two: string) {
  const [low, high] = [luminance(one), luminance(two)].sort((a, b) => a - b) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

export function mix(from: string, to: string, amount: number) {
  const target = rgb(to)
  return hex(rgb(from).map((value, at) => value + ((target[at] ?? 0) - value) * amount) as Rgb)
}

export const alpha = (color: string, amount: number) => {
  const [red, green, blue] = rgb(color)
  return `rgba(${red}, ${green}, ${blue}, ${amount})`
}

export function readable(color: string, backgrounds: string[], ratio: number) {
  const passes = (candidate: string) => backgrounds.every(back => contrast(candidate, back) >= ratio)
  if (passes(color)) return color
  const average = backgrounds.reduce((sum, back) => sum + luminance(back), 0) / backgrounds.length
  const ends = average > 0.18 ? ["#000000", "#FFFFFF"] : ["#FFFFFF", "#000000"]
  for (const end of ends) {
    for (let step = 1; step <= 20; step += 1) {
      const candidate = mix(color, end, step / 20)
      if (passes(candidate)) return candidate
    }
  }
  return ends[0] as string
}
