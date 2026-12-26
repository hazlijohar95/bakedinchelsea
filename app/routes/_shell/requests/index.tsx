import { createFileRoute, Link } from "@tanstack/react-router";
import type { RequestRow } from "../../../../worker/admin/requests.js";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { StatePill } from "../../../components/requests";
import { A, Calm } from "../../../components/ui";
import { getRequests } from "../../../server/requests";

/** The page of the requests to quote, and of those answered. */
type Search = { quote?: string; page?: string };

const word = (value: unknown) =>
  (typeof value === "string" || typeof value === "number") && value !== "" ? String(value) : undefined;

export const Route = createFileRoute("/_shell/requests/")({
  staticData: { section: "requests" },
  validateSearch: (search: Record<string, unknown>): Search => ({ quote: word(search.quote), page: word(search.page) }),
  loaderDeps: ({ search }) => ({ quote: search.quote, page: search.page }),
  loader: ({ deps }) => getRequests({ data: deps }),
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

/** The way to the pages either side of this one, for one of the two lists. */
function Pages({ list, at, more }: { list: keyof Search; at: Record<keyof Search, number>; more: boolean }) {
  const page = (n: number) => {
    const to = { ...at, [list]: n };
    const query = new URLSearchParams();
    if (to.quote > 1) query.set("quote", String(to.quote));
    if (to.page > 1) query.set("page", String(to.page));
    return `/admin/requests${query.size ? `?${query}` : ""}`;
  };
  if (at[list] === 1 && !more) return null;
  return (
    <p className="after row">
      {at[list] > 1 ? (
        <A className="tap" href={page(at[list] - 1)}>
          Back
        </A>
      ) : null}
      {more ? (
        <A className="tap" href={page(at[list] + 1)}>
          Show more
        </A>
      ) : null}
    </p>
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
            <span className="count is-waiting">{v.moreToQuote ? `${v.toQuote.length}+` : v.toQuote.length}</span>
          </>
        ) : null}
      </h2>
      {v.toQuote.length ? (
        <RequestRows rows={v.toQuote} />
      ) : (
        <Calm check>
          {v.answered.length || v.at.quote > 1 || v.at.page > 1
            ? "Every request has an answer."
            : "No requests yet. They arrive here when someone fills in the custom cake form."}
        </Calm>
      )}
      <Pages list="quote" at={v.at} more={v.moreToQuote} />
      {v.answered.length || v.at.page > 1 ? (
        <>
          <h2 className="section-head">Answered</h2>
          <RequestRows rows={v.answered} />
          <Pages list="page" at={v.at} more={v.moreAnswered} />
        </>
      ) : null}
    </Page>
  );
}
