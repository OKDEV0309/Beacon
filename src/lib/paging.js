// List pages page, search and filter on the server. The state lives in the
// URL — ?page=2&per=20&q=garry&status=hot — so a view is linkable and the
// back button works. These helpers are shared by the server pages that read
// the URL and the client filter bar that writes it.

export const PAGE_SIZES = [10, 20, 50, 100, 200, 500];
export const PAGE_SIZE = 10;

/**
 * Read paging and filter state from a page's searchParams. `facetKeys` names
 * the query-string keys that carry facet selections for this table. An
 * unknown page size falls back to the default: `defaultPer`, a page's own
 * (All Projects shows 100; Sean, Nov 2026), else PAGE_SIZE.
 */
export function readListParams(sp, facetKeys = [], { defaultPer = PAGE_SIZE } = {}) {
  const page = Math.max(1, Number.parseInt(sp?.page ?? "1", 10) || 1);
  const per = Number.parseInt(sp?.per ?? "", 10);
  const perPage = PAGE_SIZES.includes(per) ? per : defaultPer;
  const q = String(sp?.q ?? "").trim().slice(0, 100);
  const filters = {};
  for (const key of facetKeys) {
    const v = String(sp?.[key] ?? "").trim();
    if (v) filters[key] = v;
  }
  return { page, perPage, q, filters, defaultPer };
}

/**
 * Everything the pagination footer needs. A page past the end (a stale link)
 * reads as page 1, which is the page the query falls back to. `defaultPer`:
 * the page's own default size, left out of the address when chosen.
 */
export function pageInfo(total, page, perPage = PAGE_SIZE, defaultPer = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = page >= 1 && page <= pages ? page : 1;
  return {
    page: current,
    pages,
    perPage,
    defaultPer,
    total,
    from: total ? (current - 1) * perPage + 1 : 0,
    to: Math.min(total, current * perPage),
  };
}

/** Which page numbers a pager shows: the ends, and a window around the current page ("…" between). */
export function pageNumbers(page, pages) {
  const out = [];
  let last = 0;
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) {
      if (n - last > 1) out.push("…");
      out.push(n);
      last = n;
    }
  }
  return out;
}
