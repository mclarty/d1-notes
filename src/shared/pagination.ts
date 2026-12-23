export const NOTES_PAGE_SIZE = 25;

export interface PageSlice<T> {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  start: number;
  end: number;
  items: T[];
}

export function pageCountFor(total: number, pageSize = NOTES_PAGE_SIZE): number {
  if (total <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

export function clampPage(page: number, total: number, pageSize = NOTES_PAGE_SIZE): number {
  const pageCount = pageCountFor(total, pageSize);
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.trunc(page)), pageCount);
}

export function paginateList<T>(items: T[], page: number, pageSize = NOTES_PAGE_SIZE): PageSlice<T> {
  const total = items.length;
  const current = clampPage(page, total, pageSize);
  const startIndex = (current - 1) * pageSize;
  const slice = items.slice(startIndex, startIndex + pageSize);
  return {
    page: current,
    pageCount: pageCountFor(total, pageSize),
    pageSize,
    total,
    start: total === 0 ? 0 : startIndex + 1,
    end: startIndex + slice.length,
    items: slice,
  };
}

export function pageForItemIndex(index: number, pageSize = NOTES_PAGE_SIZE): number {
  if (index < 0) return 1;
  return Math.floor(index / pageSize) + 1;
}
