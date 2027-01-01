import { createFileRoute, Outlet, useMatches, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { type Badges, NAV, NAV_GROUPS, navFor, type Section } from "../../worker/admin/shared/ui.js";
import { Icon } from "../components/Icon";
import { SignOut } from "../components/sign-out";
import { A, Brand, preloadSections } from "../components/ui";
import { forgetClosedDoors } from "../lib/door-store.js";
import { getFrame } from "../server/shell";

/** Sections whose lists change while her phone sits in a pocket: they refetch when she comes back to them. */
const LIVE = new Set<Section>(["today", "orders", "calendar", "popups", "waitlist"]);
/**
 * What a refetch would disturb: a form on its way or being typed in, a question waiting for its answer, people ticked on
 * the waitlist, and door mode, which syncs by itself and must never be swapped for an error page.
 */
const LEAVE_BE =
  "form[aria-busy], dialog[open], .field input:focus, .field textarea:focus, input[name=ids]:checked, .door";
/** How long she must have been away before a live page refetches. */
const AWAY_MS = 60_000;

export const Route = createFileRoute("/_shell")({
  loader: () => getFrame(),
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

/** A live page refetches when she comes back after a minute away, unless she is in the middle of something. */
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
      // Offline, a refetch would fail and swap the screen she has for an error page.
      if (away && !document.querySelector(LEAVE_BE) && navigator.onLine) void router.invalidate();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [live, router]);
}

/**
 * The nav's sections load in the background once the frame is up, and again when she comes back after a minute away,
 * by when what was kept has aged or been let go.
 */
function usePreloadSections() {
  const router = useRouter();
  useEffect(() => {
    let cancel = preloadSections(router);
    let hiddenAt = 0;
    const onChange = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) {
        cancel();
        cancel = preloadSections(router);
      }
    };
    document.addEventListener("visibilitychange", onChange);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", onChange);
    };
  }, [router]);
}

/** A thin bar along the top while a screen loads or a form is on its way; site/admin.css shows it only after a moment. */
function Progress() {
  const loading = useRouterState({ select: (s) => s.status === "pending" });
  return <div className={loading ? "progress on" : "progress"} aria-hidden="true" />;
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

type NavItem = (typeof NAV)[number];
type NavProps = { nav: NavItem[]; section: Section | null; badges: Badges };

/** "More" on a phone stands in for the sections behind it, so it carries their counts. */
function NavLink({ item: n, nav, section, badges }: NavProps & { item: NavItem }) {
  const behind = n.place === "more" ? nav.filter((r) => r.place === "rare") : [];
  const current = n.id === section || behind.some((r) => r.id === section);
  const waiting = [n, ...behind].reduce((sum, r) => sum + (badges[r.id] ?? 0), 0);
  return (
    <A className={`nav-${n.place}`} href={n.href} aria-current={current ? "page" : undefined}>
      <Icon name={n.id} />
      <span>
        {n.label}
        <NavBadge n={waiting} />
      </span>
    </A>
  );
}

/** The bar along a phone's foot, or the sidebar in its groups. */
function Nav(props: NavProps) {
  const { nav } = props;
  return (
    <nav className="nav" aria-label="Main">
      {NAV_GROUPS.map((group) => (
        <div className="nav-group" key={group}>
          {nav
            .filter((n) => n.group === group)
            .map((n) => (
              <NavLink key={n.id} item={n} {...props} />
            ))}
        </div>
      ))}
      {nav
        .filter((n) => n.place === "more")
        .map((n) => (
          <NavLink key={n.id} item={n} {...props} />
        ))}
    </nav>
  );
}

function Shell() {
  const { badges, popupOnly } = Route.useLoaderData();
  const section = useSection();
  useRefetchOnReturn(section !== null && LIVE.has(section));
  usePreloadSections();
  useEffect(() => {
    forgetClosedDoors(Date.now()).catch(() => {});
  }, []);
  return (
    <>
      <Progress />
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="side">
        <Brand onDark />
        <Nav nav={navFor(popupOnly)} section={section} badges={badges} />
        <SignOut className="signout" />
      </header>
      <p className="sr-only" role="status" id="announce" />
      <main className="main" id="main">
        <Outlet />
      </main>
    </>
  );
}
