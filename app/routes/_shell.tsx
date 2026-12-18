import { createFileRoute, Outlet, useMatches, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { type Badges, NAV, RARE, type Section } from "../../worker/admin/ui.js";
import { Icon } from "../components/Icon";
import { A, Brand } from "../components/ui";
import { getBadges } from "../server/shell";

/** Sections whose lists change while her phone sits in a pocket: they refetch when she comes back to them. */
const LIVE = new Set<Section>(["today", "orders", "calendar"]);
/** How long she must have been away before a live page refetches. */
const AWAY_MS = 60_000;

export const Route = createFileRoute("/_shell")({
  loader: () => getBadges(),
  component: Shell,
});

const SECTIONS = new Set<string>(NAV.map((n) => n.id));
const isSection = (value: unknown): value is Section => typeof value === "string" && SECTIONS.has(value);

/** The section the deepest route claims: its loader's `section` if it says one, else its static one. */
function useSection(): Section | null {
  return useMatches({
    select: (matches) => {
      for (const match of [...matches].reverse()) {
        const data: unknown = match.loaderData;
        if (typeof data === "object" && data !== null && "section" in data && isSection(data.section)) {
          return data.section;
        }
        if (match.staticData.section) return match.staticData.section;
      }
      return null;
    },
  });
}

/** A live page refetches when she comes back after a minute away, unless she has a form half filled in. */
function useRefetchOnReturn(live: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!live) return;
    let hiddenAt = 0;
    const onChange = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt && Date.now() - hiddenAt >= AWAY_MS;
      const typing = document.querySelector("form[aria-busy], .field input:focus, .field textarea:focus");
      // Offline, a refetch would fail and swap the screen she has for an error page.
      if (away && !typing && navigator.onLine) void router.invalidate();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [live, router]);
}

function NavBadge({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className="nav-badge">
      <span className="sr-only">, </span>
      {n}
      <span className="sr-only"> waiting</span>
    </span>
  );
}

/** "More" on a phone stands in for the sections behind it, so it carries their counts. */
function Nav({ section, badges }: { section: Section | null; badges: Badges }) {
  return (
    <nav className="nav" aria-label="Main">
      {NAV.map((n) => {
        const current = n.id === section || (n.place === "more" && RARE.some((r) => r.id === section));
        const waiting =
          n.place === "more" ? RARE.reduce((sum, r) => sum + (badges[r.id] ?? 0), 0) : (badges[n.id] ?? 0);
        return (
          <A key={n.id} className={`nav-${n.place}`} href={n.href} aria-current={current ? "page" : undefined}>
            <Icon name={n.id} />
            <span>
              {n.label}
              <NavBadge n={waiting} />
            </span>
          </A>
        );
      })}
    </nav>
  );
}

function Shell() {
  const badges = Route.useLoaderData();
  const section = useSection();
  useRefetchOnReturn(section !== null && LIVE.has(section));
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="side">
        <Brand />
        <Nav section={section} badges={badges} />
        <form className="signout" method="post" action="/admin/logout">
          <button type="submit" className="btn quiet">
            Sign out
          </button>
        </form>
      </header>
      <p className="sr-only" role="status" id="announce" />
      <main className="main" id="main">
        <Outlet />
      </main>
    </>
  );
}
