import { createFileRoute, Link } from "@tanstack/react-router";
import { count } from "../../../../../worker/admin/ui.js";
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
                <dt>Pass holders to email</dt>
                <dd>{holders}</dd>
              </div>
              <div>
                <dt>Slices they paid for</dt>
                <dd>{slices}</dd>
              </div>
              <div>
                <dt>To refund</dt>
                <dd>{rm(owedSen)}</dd>
              </div>
            </dl>
            <p>
              Each holder gets an email that it's off and that they'll have all their money back. Cancelling doesn't
              send the refunds: they are listed on the next page, one tap each.
            </p>
          </>
        ) : (
          <p>Nobody has a paid pass, so there is nothing to refund.</p>
        )}
        {collected ? (
          <p>
            {count(collected, "pass", "passes")} already collected {collected === 1 ? "stays" : "stay"} as{" "}
            {collected === 1 ? "it is" : "they are"}, with no refund.
          </p>
        ) : null}
        {paying ? (
          <p>
            {count(paying, "person is", "people are")} part-way through paying. Their payment{" "}
            {paying === 1 ? "link stops" : "links stop"} working.
          </p>
        ) : null}
        <p>It comes off the website. You can't undo this.</p>
      </div>
      <div className="other-actions">
        <ActionForm action={cancelPopup} hidden={{ id }}>
          <button type="submit" className="btn danger solid">
            Cancel pop-up{holders ? ` and email ${count(holders, "holder")}` : ""}
          </button>
        </ActionForm>
        <Link className="btn" to="/popups/$id" params={{ id }} activeOptions={EXACT}>
          Keep pop-up
        </Link>
      </div>
    </Page>
  );
}
