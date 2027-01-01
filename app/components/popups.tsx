import type { ReactNode } from "react";
import type { Status } from "../../worker/domain/order.js";
import type { Phase } from "../../worker/domain/popup.js";

const PHASES: Record<Phase, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "wait" },
  upcoming: { label: "Scheduled", tone: "go" },
  early: { label: "Early access", tone: "go" },
  open: { label: "Pre-orders open", tone: "go" },
  sold_out: { label: "Sold out", tone: "ready" },
  closed: { label: "Pre-orders closed", tone: "ready" },
  live: { label: "Live", tone: "warm" },
  done: { label: "Ended", tone: "done" },
  cancelled: { label: "Cancelled", tone: "off" },
};

export function PhasePill({ phase }: { phase: Phase }) {
  return <span className={`pill ${PHASES[phase].tone}`}>{PHASES[phase].label}</span>;
}

/** Where a pass stands, unless it is simply paid. Two hand-overs means two phones handed it over offline. */
export function PassStatus({ pass }: { pass: { status: Status; handovers: number } }) {
  if (pass.status === "collected")
    return pass.handovers > 1 ? (
      <span className="pill off">Duplicate collection</span>
    ) : (
      <span className="pill done">Collected</span>
    );
  if (pass.status === "paid") return null;
  if (pass.status === "pending_payment") return <span className="pill wait">Payment pending</span>;
  return <span className="pill off">Cancelled</span>;
}

/** A wide table that scrolls sideways on a phone, and takes focus so it can scroll by keyboard. */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: the scrolling box admin.css styles; a region so it can be reached.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so it takes focus to scroll by keyboard.
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}
