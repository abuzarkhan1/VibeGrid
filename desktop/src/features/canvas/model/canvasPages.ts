// A canvas work's page list as one ordered run of pages and dividers, and
// back. Works store pages in their order plus each divider's anchor, so page
// order stays where every reader looks for it.

import type {
  CanvasPage,
  CanvasPageDivider,
  CanvasPageOperation,
  CanvasWork,
} from "./types";

export const CANVAS_MAX_PAGE_DIVIDERS = 32;

export type CanvasPageListItem<P extends { readonly id: string } = CanvasPage> =
  | { readonly kind: "page"; readonly id: string; readonly page: P }
  | { readonly kind: "divider"; readonly id: string };

/**
 * The page list in display order: pages in their order, each divider right
 * above the page it names (dividers naming one page keep their order). A
 * divider naming no page, or no existing page, goes after the last page.
 */
export function canvasPageList<
  P extends { readonly id: string },
>(work: {
  readonly pages: readonly P[];
  readonly dividers?: readonly CanvasPageDivider[] | undefined;
}): CanvasPageListItem<P>[] {
  const dividers = work.dividers ?? [];
  const pageIds = new Set(work.pages.map((page) => page.id));
  const above = new Map<string, CanvasPageListItem<P>[]>();
  const trailing: CanvasPageListItem<P>[] = [];
  for (const divider of dividers) {
    const item = { kind: "divider", id: divider.id } as const;
    if (divider.beforePageId !== null && pageIds.has(divider.beforePageId)) {
      const list = above.get(divider.beforePageId) ?? [];
      list.push(item);
      above.set(divider.beforePageId, list);
    } else trailing.push(item);
  }
  return [
    ...work.pages.flatMap((page) => [
      ...(above.get(page.id) ?? []),
      { kind: "page" as const, id: page.id, page },
    ]),
    ...trailing,
  ];
}

/** The pages in list order and every divider anchored to the page after it. */
export function canvasPageListParts<P extends { readonly id: string }>(
  items: readonly CanvasPageListItem<P>[],
): { pages: P[]; dividers: CanvasPageDivider[] } {
  const pages: P[] = [];
  const dividers: CanvasPageDivider[] = [];
  items.forEach((item, index) => {
    if (item.kind === "page") {
      pages.push(item.page);
      return;
    }
    const next = items
      .slice(index + 1)
      .find((candidate) => candidate.kind === "page");
    dividers.push({
      id: item.id,
      beforePageId: next ? next.id : null,
    });
  });
  return { pages, dividers };
}

/**
 * The list with `id` moved right before `beforeId` (null: last). Moving an
 * item before itself changes nothing. Throws when either ID is not listed.
 */
export function moveCanvasPageListItem<P extends { readonly id: string }>(
  items: readonly CanvasPageListItem<P>[],
  id: string,
  beforeId: string | null,
): CanvasPageListItem<P>[] {
  const moving = items.find((item) => item.id === id);
  if (!moving) throw new Error("Canvas page not found.");
  if (beforeId === id) return [...items];
  const rest = items.filter((item) => item !== moving);
  const at =
    beforeId === null
      ? rest.length
      : rest.findIndex((item) => item.id === beforeId);
  if (at < 0) throw new Error("Destination page not found.");
  rest.splice(at, 0, moving);
  return rest;
}

/** Applies one page operation to a work document for optimistic updates. */
export function applyPageOperationOptimistic(
  work: CanvasWork,
  operation: CanvasPageOperation,
): CanvasWork {
  const updatePage = (
    pageId: string,
    update: (page: CanvasPage) => CanvasPage,
  ): CanvasWork => ({
    ...work,
    pages: work.pages.map((page) => (page.id === pageId ? update(page) : page)),
  });
  switch (operation.op) {
    case "add":
      if (work.pages.some((page) => page.id === operation.page.id)) return work;
      return { ...work, pages: [...work.pages, operation.page] };
    case "rename": {
      const title = operation.title.trim();
      if (!title) return work;
      return updatePage(operation.pageId, (page) => ({ ...page, title }));
    }
    case "delete": {
      if (work.pages.length <= 1) return work;
      if (!work.pages.some((page) => page.id === operation.pageId)) return work;
      return {
        ...work,
        pages: work.pages.filter((page) => page.id !== operation.pageId),
        dividers: (work.dividers ?? []).map((divider) =>
          divider.beforePageId === operation.pageId
            ? { ...divider, beforePageId: null }
            : divider,
        ),
      };
    }
    case "reorder": {
      const byId = new Map(work.pages.map((page) => [page.id, page]));
      const pages = operation.pageIds
        .map((id) => byId.get(id))
        .filter((page): page is CanvasPage => page !== undefined);
      return pages.length === work.pages.length ? { ...work, pages } : work;
    }
    case "set_icon":
      return updatePage(operation.pageId, (page) => {
        const next = { ...page };
        if (operation.icon) next.icon = operation.icon;
        else delete next.icon;
        return next;
      });
    case "set_color":
      return updatePage(operation.pageId, (page) => {
        const next = { ...page };
        if (operation.color) next.color = operation.color;
        else delete next.color;
        return next;
      });
    case "add_divider": {
      const dividers = work.dividers ?? [];
      if (dividers.some((divider) => divider.id === operation.id)) return work;
      return {
        ...work,
        dividers: [
          ...dividers,
          { id: operation.id, beforePageId: operation.beforePageId ?? null },
        ],
      };
    }
    case "delete_divider":
      return {
        ...work,
        dividers: (work.dividers ?? []).filter(
          (divider) => divider.id !== operation.id,
        ),
      };
    case "move": {
      try {
        const moved = moveCanvasPageListItem(
          canvasPageList(work),
          operation.id,
          operation.beforePageId ?? null,
        );
        const parts = canvasPageListParts(moved);
        return { ...work, pages: parts.pages, dividers: parts.dividers };
      } catch {
        return work;
      }
    }
  }
}
