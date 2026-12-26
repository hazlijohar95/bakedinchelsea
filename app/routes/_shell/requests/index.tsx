import { createFileRoute, Link } from "@tanstack/react-router";
import type { RequestRow } from "../../../../worker/admin/requests.js";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { StatePill } from "../../../components/requests";
import { Calm } from "../../../components/ui";
import { getRequests } from "../../../server/requests";

export const Route = createFileRoute("/_shell/requests/")({
  staticData: { section: "requests" },
  loader: () => getRequests(),
  head: () => title("Custom requests"),
  component: Requests,
});

function RequestRows({ rows }: { rows: RequestRow[] }) {
  return (
    <ul className="rows table requests-table">
      {rows.map((r) => (
        <li key={r.id}>
          <Link className="row-link" to="/requests/$id" params={{ id: r.id }}>
            <span className="cell-name">{r.name}</span>
            <span className="row-meta">
              <span className="cell-when">
                For {r.wanted}
                {r.passed ? (
                  <>
                    , <span className="date-passed">date passed</span>
                  </>
                ) : null}
              </span>
              {r.servings ? <span className="sep"> · </span> : null}
              <span>{r.servings}</span>
            </span>
            <span className="cell-extra">{r.flavour}</span>
            <span className="cell-status">{r.state === "to_quote" ? null : <StatePill state={r.state} />}</span>
            <Icon name="chevron" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Requests() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Custom requests</h1>
      </header>
      <h2 className="section-head">
        To quote
        {v.toQuote.length ? (
          <>
            {" "}
            <span className="count is-waiting">{v.toQuote.length}</span>
          </>
        ) : null}
      </h2>
      {v.toQuote.length ? (
        <RequestRows rows={v.toQuote} />
      ) : (
        <Calm check>
          {v.total
            ? "Every request has an answer."
            : "No requests yet. They arrive here when someone fills in the custom cake form."}
        </Calm>
      )}
      {v.answered.length ? (
        <>
          <h2 className="section-head">Answered</h2>
          <RequestRows rows={v.answered} />
        </>
      ) : null}
    </Page>
  );
}
