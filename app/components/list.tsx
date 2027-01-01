// What every long list shares: the search box, the way to its other pages and the way back to her place in it, so they
// work the same on each screen.

import { useRouter } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fromPerson, hrefAt, keepPlace, type List, leavePerson, nearestTo, type Place, placeIn } from "../lib/place.js";
import { Icon } from "./Icon";
import { A } from "./ui";

/**
 * The search box. It searches on Enter, puts the words in the page's address, and has its own way to clear them. A
 * search looks through everything, so the page draws its results in place of its tabs.
 */
export function SearchBox({
  label,
  placeholder,
  query,
  href,
  onSearch,
}: {
  label: string;
  placeholder: string;
  /** What the page searched for; empty when it isn't searching. */
  query: string;
  /** The page's address for a search, or for none. */
  href: (query: string) => string;
  /** Called as she searches, before the page changes. */
  onSearch?: () => void;
}) {
  const router = useRouter();
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = new FormData(event.currentTarget).get("q");
    onSearch?.();
    void router.navigate({ href: href(typeof q === "string" ? q.trim() : ""), resetScroll: false });
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: the form itself is the search landmark admin.css styles as .search
    <form className={query ? "search is-searching" : "search"} role="search" action={href("")} onSubmit={search}>
      <label className="sr-only" htmlFor="f-q">
        {label}
      </label>
      <Icon name="search" />
      <input
        // A new search, or clearing one, puts what the page searched for back in the box.
        key={query}
        type="search"
        id="f-q"
        name="q"
        defaultValue={query}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      {query ? (
        <A className="search-clear" href={href("")} stay aria-label="Clear search">
          <Icon name="close" />
        </A>
      ) : null}
    </form>
  );
}

/** What a search found, in place of the list's tabs. */
export function Matching({ query, found }: { query: string; found: boolean }) {
  return <h2 className="section-head">{found ? `Results for “${query}”` : `No results for “${query}”`}</h2>;
}

/**
 * A button to what comes before or after. At the end, with nowhere `to` go, it stays in place switched off, so nothing
 * moves under her thumb.
 */
export function StepLink({
  to,
  label,
  children,
  ...rest
}: {
  to: string | null;
  label: string;
  children: ReactNode;
  stay?: boolean;
  replace?: boolean;
  onClick?: () => void;
}) {
  return to ? (
    <A className="btn" href={to} aria-label={label} {...rest}>
      {children}
    </A>
  ) : (
    <span className="btn is-off" aria-hidden="true">
      {children}
    </span>
  );
}

/**
 * The way to a list's other pages: one back or on, the first and the last, and the page number itself, which opens a
 * list of them all. `pages` is how many there are, where that is known; without it there is only back and on.
 * `top`: the id of what heads the list. Pressed from under it, the next page starts there.
 */
export function Pager({
  page,
  pages,
  more = pages !== undefined && page < pages,
  href,
  label = "Pages",
  top,
  rangeOf,
}: {
  page: number;
  pages?: number;
  more?: boolean;
  href: (page: number) => string;
  label?: string;
  top: string;
  /** What a page holds, such as "51 to 100", beside its number in the list of pages. */
  rangeOf?: (page: number) => string;
}) {
  const router = useRouter();
  /** The page she asked for here. Going back to one instead returns to where she was on it. */
  const wanted = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect runs because the page changed
  useEffect(() => {
    if (wanted.current !== page) return;
    wanted.current = 0;
    const head = document.getElementById(top);
    if (head && head.getBoundingClientRect().top < 0) head.scrollIntoView({ block: "start" });
  }, [page]);
  if (page === 1 && !more) return null;
  const many = pages !== undefined && pages > 2;
  /** A link to page `n`, or nowhere when she is at that end already. */
  const to = (n: number, can: boolean) => ({
    to: can ? href(n) : null,
    stay: true,
    onClick: () => {
      wanted.current = n;
    },
  });
  return (
    <nav className="pager" aria-label={label}>
      <StepLink {...to(page - 1, page > 1)} label="Previous page">
        <Icon name="chevron" />
      </StepLink>
      {many ? (
        <StepLink {...to(1, page > 1)} label="First page">
          1
        </StepLink>
      ) : null}
      {pages ? (
        <span className="btn pager__pick">
          <span aria-hidden="true">
            <span className="pager__word">Page </span>
            {page} of {pages}
          </span>
          <select
            aria-label={`Page ${page} of ${pages}. Go to page`}
            value={page}
            onChange={(event) => {
              wanted.current = Number(event.currentTarget.value);
              void router.navigate({ href: href(wanted.current), resetScroll: false });
            }}
          >
            {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                Page {n}
                {rangeOf ? `: ${rangeOf(n)}` : ""}
              </option>
            ))}
          </select>
        </span>
      ) : (
        <span className="muted">Page {page}</span>
      )}
      {many ? (
        <StepLink {...to(pages, page < pages)} label="Last page">
          {pages}
        </StepLink>
      ) : null}
      <StepLink {...to(page + 1, more)} label="Next page">
        <Icon name="chevron" />
      </StepLink>
    </nav>
  );
}

/** Space at the top and the foot of the screen where a row isn't easy to see: the foot has the nav, and the bar above it. */
const CLEAR = { top: 60, bottom: 160 };

/** The id a row goes by on the page, for coming back to it. */
export const rowId = (id: string) => `row-${id}`;

/**
 * Keeps her place in a list of people, and brings her back to it from someone's page: to them, or to whoever came next if
 * they have left the list. Having gone on from person to person past the end of the page she left, she lands on the page
 * the last of them is on; `size` is how many a page shows. Answers with whom she came back from, to point out. Each row
 * needs its `rowId`.
 */
export function usePlace(list: List, href: string, ids: string[], size?: number): string {
  const router = useRouter();
  const [last, setLast] = useState("");
  const returning = useRef<Place | null>(null);
  const shown = ids.join();
  useLayoutEffect(() => {
    if (returning.current || !fromPerson(list)) return;
    const before = placeIn(list);
    if (!before?.last) return;
    returning.current = before;
    setLast(before.last);
  }, [list]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the list opens, and once more if that was the wrong page
  useLayoutEffect(() => {
    const before = returning.current;
    if (!before) return;
    // After the router has put the page at its top, or where it was.
    const frame = requestAnimationFrame(() => {
      returning.current = null;
      const there = hrefAt(before, before.last, size);
      if (before.whole && there !== href && !ids.includes(before.last)) {
        // Once only: on that page, `whole` is off.
        returning.current = { ...before, whole: false };
        void router.navigate({ href: there, replace: true, resetScroll: false });
        return;
      }
      const to = nearestTo(before.ids, before.last, ids);
      const row = to && document.getElementById(rowId(to));
      if (!row) return;
      const { top, bottom } = row.getBoundingClientRect();
      if (top < CLEAR.top || bottom > window.innerHeight - CLEAR.bottom) row.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  useEffect(() => {
    keepPlace(list, { href, ids: shown ? shown.split(",") : [], whole: false, last: placeIn(list)?.last ?? "" });
  }, [list, href, shown]);
  return last;
}

/**
 * From someone's page: her place in the list she found them in, or null when she came another way. `everyone` reads who
 * is on all the list's pages, for a page that leads on to the next person; it must be the same function each time.
 */
export function usePlaceOf(
  list: List,
  id: string,
  everyone?: (search: URLSearchParams) => Promise<string[]>,
): Place | null {
  const [place, setPlace] = useState<Place | null>(null);
  useEffect(() => {
    const was = placeIn(list);
    setPlace(was);
    if (!was?.ids.includes(id)) return;
    const here = { ...was, last: id };
    keepPlace(list, here);
    if (!everyone || was.whole) return;
    let gone = false;
    everyone(new URL(was.href, window.location.origin).searchParams)
      .then((ids) => {
        if (gone || !ids.includes(id)) return;
        const all = { ...here, ids, whole: true };
        keepPlace(list, all);
        setPlace(all);
      })
      // Without it, the arrows stop at the ends of the page she was on.
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [list, id, everyone]);
  useLayoutEffect(() => () => leavePerson(list), [list]);
  return place;
}

/**
 * The link from someone's page back to the list she found them in, at the page, filter and search she left. `href` is
 * the list itself, for when she came another way.
 */
export function BackToList({
  list,
  id,
  href,
  children,
}: {
  list: List;
  id: string;
  href: string;
  children: ReactNode;
}) {
  const place = usePlaceOf(list, id);
  return <A href={place?.href ?? href}>{children}</A>;
}
