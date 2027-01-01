import { enabled } from "../src/app/ports"
test.each([
  [true, true, true, true, true],
  [true, undefined, true, true, false],
  [true, true, false, true, false],
  [false, true, true, true, false],
  [true, true, true, false, false],
] as const)("flags %s %s %s %s", (build, host, grant, os, expected) => {
  expect(enabled(build, host, grant, os)).toBe(expected)
})
