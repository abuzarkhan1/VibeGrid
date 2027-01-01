import { CAPABILITIES, OPERATIONS } from "../src/api/generated/contract"
import fixtures from "../src/api/generated/fixtures.json"
import * as validators from "../src/api/generated/validators"
import { CAPABILITY_COPY, REQUIRED } from "../src/security/grants"

test.each(fixtures.map(fixture => [fixture.file, fixture] as const))("%s", (_, fixture) => {
  const validate = validators[fixture.schema as keyof typeof validators]
  expect(validate(fixture.value)).toBe(fixture.valid)
})

test("every action names the permission it needs", () => {
  expect(Object.keys(REQUIRED).sort()).toEqual([...OPERATIONS].sort())
  expect(Object.keys(CAPABILITY_COPY).sort()).toEqual([...CAPABILITIES].sort())
})
