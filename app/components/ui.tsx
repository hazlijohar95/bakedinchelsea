// Small pieces every section shares. Their words and rules come from worker/admin/ui.js, so the admin, its emails
// and its tests agree on them.

import { useRouter } from "@tanstack/react-router";
import type { AnchorHTMLAttributes, FocusEvent, MouseEvent, TouchEvent } from "react";
import { NAV, STATUS_LABEL, TONE, whatsapp } from "../../worker/admin/shared/ui.js";
import type { Standing } from "../../worker/domain/order.js";
import { mailto } from "../../worker/http.js";
import { Icon } from "./Icon";

/** The logo: the label on the sign-in pages, and its lettering alone on the frame's blackberry. */
export function Brand({ onDark = false }: { onDark?: boolean }) {
  return (
    <a className="brand" href="/admin" aria-label="Baked in Chelsea admin">
      {onDark ? (
        <img src="/assets/brand/wordmark-icing.svg" width="152" height="24" alt="" />
      ) : (
        <img src="/assets/brand/logo.svg" width="152" height="36" alt="" />
      )}
    </a>
  );
}

/** A title for a heading. The display font has no "№", and another font's stands out, so it is written "Nº". */
export const headingOf = (title: string) => title.replaceAll("№", "Nº");

/** An order's standing, in Marina's words. */
export function Pill({ status }: { status: Standing }) {
  return <span className={`pill ${TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}

/**
 * WhatsApp, call and email as three buttons, with the details written out below for reading aloud. Either can be
 * empty once the retention job has removed a customer's details. `person` is the id of the record they're on, for a
 * link to everything else they've done.
 */
export function Contact({
  phone,
  email,
  text,
  person,
}: {
  phone: string;
  email: string;
  text?: string;
  person?: string;
}) {
  if (!phone && !email) return <p className="muted">Contact details removed.</p>;
  return (
    <>
      <div className="contact">
        {phone ? (
          <a className="btn wa" href={whatsapp(phone, text)} target="_blank" rel="noopener">
            <Icon name="whatsapp" />
            WhatsApp
          </a>
        ) : null}
        {phone ? (
          <a className="btn" href={`tel:${phone}`}>
            <Icon name="phone" />
            Call
          </a>
        ) : null}
        {email ? (
          <a className="btn" href={mailto(email)}>
            <Icon name="mail" />
            Email
          </a>
        ) : null}
      </div>
      <p className="contact-details muted break">
        {phone ? <span>{phone}</span> : null}
        {email ? <span>{email}</span> : null}
      </p>
      {person ? (
        <p>
          <A className="tap" href={`/admin/customers/${person}`}>
            Customer history
          </A>
        </p>
      ) : null}
    </>
  );
}

/** An explanation that isn't needed every time, opened from a small button beside what it explains, `about`. */
export function Help({ id, about, children }: { id: string; about: string; children: React.ReactNode }) {
  return (
    <>
      <button type="button" className="help no-print" popoverTarget={id} aria-label={`About ${about}`}>
        <Icon name="help" />
      </button>
      <span className="help-text" id={id} popover="auto">
        {children}
      </span>
    </>
  );
}

/** A part of a bar: how many, and which colour. */
export type Share = { n: number; tone: "sold" | "held" | "table" };

/**
 * How much of something is taken, as a bar that fills: slices sold, cakes booked, emails sent. It is a picture of
 * numbers written beside it, so a screen reader skips it.
 */
export function Meter({ parts, of }: { parts: Share[]; of: number }) {
  return (
    <span className="meter is-soft" aria-hidden="true">
      {parts
        .filter((p) => p.n > 0)
        .map((p) => (
          <span
            key={p.tone}
            className={`is-${p.tone}`}
            style={{ width: `${Math.min(100, (p.n / Math.max(of, 1)) * 100)}%` }}
          />
        ))}
    </span>
  );
}

/** "Nothing needs you right now." with its tick. */
export function Calm({ children, check = false }: { children: React.ReactNode; check?: boolean }) {
  return (
    <p className="calm">
      {check ? <Icon name="check" /> : null}
      {children}
    </p>
  );
}

type Router = ReturnType<typeof useRouter>;

/**
 * Load the page at an admin address in the background, kept for when she goes there. The router reads `href` in place
 * of `to`; its types just want a `to` beside it.
 */
export function preloadHref(router: Router, href: string) {
  void router.preloadRoute({ to: ".", href });
}

/** How long after it is asked for the nav's sections start loading, clear of whatever the page is loading itself. */
const SECTIONS_AFTER_MS = 1500;

/**
 * In a moment, load each section in the nav in the background, so going to one shows it at once instead of after a
 * trip to the server. A section kept this way that has aged refetches as it opens, as one visited before does. Not
 * offline, and not at the door, which runs on whatever signal the venue has. Customers waits until she shows she
 * means to go there: it reads every order there has been. Returns a cancel.
 */
export function preloadSections(router: Router): () => void {
  const timer = setTimeout(() => {
    const here = window.location.pathname.replace(/\/+$/, "");
    if (!navigator.onLine || here.endsWith("/door")) return;
    for (const n of NAV) if (n.href !== here && n.id !== "customers") preloadHref(router, n.href);
  }, SECTIONS_AFTER_MS);
  return () => clearTimeout(timer);
}

/**
 * A link to an admin address written out as a string, such as one a loader built ("/admin/orders/BIC-ABC234?m=moved").
 * It navigates inside the app like a <Link>; where a route is known when writing the code, use <Link> for its types.
 * Like a <Link>, it starts loading the page as soon as she shows she means to go there: a finger landing on it, the
 * pointer resting on it, or keyboard focus, so the page is often there by the time the tap ends. `stay` is for a tab:
 * it changes the list under her finger, so the page doesn't go back to its top. `replace` takes this page's place in the
 * history, so Back leads past it.
 */
export function A({
  href,
  stay = false,
  replace = false,
  onClick,
  onMouseEnter,
  onTouchStart,
  onFocus,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; stay?: boolean; replace?: boolean }) {
  const router = useRouter();
  const inside = /^\/admin(?:[/?#]|$)/.test(href);
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (!inside || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || rest.target) return;
    event.preventDefault();
    void router.navigate({ href, resetScroll: !stay, replace });
  }
  const preload = () => {
    if (inside && !rest.target) preloadHref(router, href);
  };
  return (
    <a
      href={href}
      onClick={follow}
      onMouseEnter={(event: MouseEvent<HTMLAnchorElement>) => {
        onMouseEnter?.(event);
        preload();
      }}
      onTouchStart={(event: TouchEvent<HTMLAnchorElement>) => {
        onTouchStart?.(event);
        preload();
      }}
      onFocus={(event: FocusEvent<HTMLAnchorElement>) => {
        onFocus?.(event);
        preload();
      }}
      {...rest}
    />
  );
}
