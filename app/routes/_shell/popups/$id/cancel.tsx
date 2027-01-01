import { createFileRoute, Link } from "@tanstack/react-router";
import { count } from "../../../../../worker/admin/shared/ui.js";
import { rm } from "../../../../../worker/domain/money.js";
import { ActionForm } from "../../../../components/forms";
import { Page, title } from "../../../../components/Page";
import { headingOf } from "../../../../components/ui";
import { cancelPopup, getCancelPopup } from "../../../../server/popups";

// The confirmation before a pop-up is cancelled: it emails every pass holder, and it can't be undone.

export const Route = createFileRoute("/_shell/popups/$id/cancel")({
  staticData: { section: "popups" },
  loader: ({ params }) => getCancelPopup({ data: { id: params.id } }),
  head: ({ loaderData }) => title(loaderData ? `Cancel ${loaderData.popup.title}` : "Cancel pop-up"),
  component: CancelPopup,
});

/** The pop-up's page is this one's parent path, so a link back to it would otherwise mark itself as the current page. */
const EXACT = { exact: true };

function CancelPopup() {
  const { popup, holders, slices, owedSen, collected, paying } = Route.useLoaderData();
  const { id } = popup;
  return (
    <Page>
      <p className="crumb">
        <Link to="/popups/$id" params={{ id }} activeOptions={EXACT}>
          {popup.title}
        </Link>
      </p>
      <h1>Cancel {headingOf(popup.title)}?</h1>
      <p className="lede">{popup.when}</p>
      <div className="card">
        {holders ? (
          <>
            <dl className="facts">
              <div>
                <dt>Pass holders to notify</dt>
                <dd>{holders}</dd>
              </div>
              <div>
                <dt>Paid slices</dt>
                <dd>{slices}</dd>
              </div>
              <div>
                <dt>Refund total</dt>
                <dd>{rm(owedSen)}</dd>
              </div>
            </dl>
            <p>
              Pass holders will be notified by email of the cancellation and their full refund. Refunds aren't
              automatic: issue them on the next page.
            </p>
          </>
        ) : (
          <p>No paid passes. No refunds due.</p>
        )}
        {collected ? <p>{count(collected, "pass", "passes")} already collected. No refund due.</p> : null}
        {paying ? <p>{count(paying, "checkout")} in progress. Payment links will be disabled.</p> : null}
        <p>The pop-up will be removed from the website. This action can't be undone.</p>
      </div>
      <div className="other-actions">
        <ActionForm action={cancelPopup} hidden={{ id }}>
          <button type="submit" className="btn danger solid">
            Cancel pop-up{holders ? ` and notify ${count(holders, "pass holder")}` : ""}
          </button>
        </ActionForm>
        <Link className="btn" to="/popups/$id" params={{ id }} activeOptions={EXACT}>
          Keep pop-up
        </Link>
      </div>
    </Page>
  );
}
