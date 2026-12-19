export function isAtxHeadingLine(line: string): boolean {
  return /^\s{0,3}#{1,6}(?:\s|$)/.test(line);
}
