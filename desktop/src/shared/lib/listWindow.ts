export const LIST_PAGE_SIZE = 32;

export function listWindowSize(
  total: number,
  requested: number,
  requiredIndex = -1,
): number {
  if (total <= 0) return 0;
  return Math.min(
    total,
    Math.max(LIST_PAGE_SIZE, requested, requiredIndex + 1),
  );
}
