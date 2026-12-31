import { expect, it, vi } from "vitest";
import { fetchCreditSpend } from "./creditSpend";

const query = vi.hoisted(() => vi.fn());
vi.mock("./usageApi", () => ({ usageQueryModels: query }));

it("adds up this month and all time across models", async () => {
  const row = (credits?: number) => ({ totals: { credits } });
  query.mockImplementation(async (filter: { from?: number }) =>
    filter.from == null ? [row(5), row(2.5), row()] : [row(2.5)],
  );
  const now = new Date(2026, 11, 31, 12).getTime();
  expect(await fetchCreditSpend("codebuddy", now)).toEqual({ month: 2.5, total: 7.5 });
  expect(query).toHaveBeenCalledWith({
    providers: ["codebuddy"],
    from: new Date(2026, 11, 1).getTime(),
  });
});
