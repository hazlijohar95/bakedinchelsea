// What every long list shares: the search box and the way to its other pages, so they work the same on each screen.

import { useRouter } from "@tanstack/react-router";
import type { FormEvent } from "react";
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

/** The way to the pages either side of this one. `pages` is how many there are, where that is known. */
export function Pager({
  page,
  pages,
  more = pages !== undefined && page < pages,
  href,
  label = "Pages",
}: {
  page: number;
  pages?: number;
  more?: boolean;
  href: (page: number) => string;
  label?: string;
}) {
  if (page === 1 && !more) return null;
  return (
    <nav className="pager" aria-label={label}>
      {page > 1 ? (
        <A className="btn small" href={href(page - 1)}>
          Previous
        </A>
      ) : null}
      <span className="muted">
        Page {page}
        {pages ? ` of ${pages}` : ""}
      </span>
      {more ? (
        <A className="btn small" href={href(page + 1)}>
          Next
        </A>
      ) : null}
    </nav>
  );
}
