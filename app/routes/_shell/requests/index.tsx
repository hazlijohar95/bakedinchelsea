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
    <ul className="rows card">
      {rows.map((r) => (
        <li key={r.id}>
          <Link className="row-link" to="/requests/$id" params={{ id: r.id }}>
            <span className="row-text">
              <strong>{r.name}</strong>
              <span className="muted">
                For {r.wanted}
                {r.servings ? ` · ${r.servings}` : ""}
                {r.passed ? (
                  <>
                    {" "}
                    · <span className="date-passed">date passed</span>
                  </>
                ) : null}
              </span>
              {r.flavour ? <span className="muted">{r.flavour}</span> : null}
            </span>
            {r.state === "to_quote" ? null : <StatePill state={r.state} />}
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
      <h1>Custom requests</h1>
      <h2 className="section-head">
        To quote
        {v.toQuote.length ? (
          <>
            {" "}
            <span className="count">{v.toQuote.length}</span>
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
