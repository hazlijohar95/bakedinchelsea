import { QUOTE_STATE, type QuoteState } from "../../worker/admin/shared/requests.js";

/** Where a request stands, as a pill. */
export function StatePill({ state }: { state: QuoteState }) {
  return <span className={`pill ${QUOTE_STATE[state].tone}`}>{QUOTE_STATE[state].label}</span>;
}
