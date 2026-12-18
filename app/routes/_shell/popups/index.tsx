import { createFileRoute, Link } from "@tanstack/react-router";
import { Icon } from "../../../components/Icon";
import { Page, title } from "../../../components/Page";
import { PhasePill } from "../../../components/popups";
import { A } from "../../../components/ui";
import { getPopupList } from "../../../server/popups";

export const Route = createFileRoute("/_shell/popups/")({
  staticData: { section: "popups" },
  validateSearch: (search: Record<string, unknown>): { past?: string } => ({
    ...search,
    past: typeof search.past === "string" ? search.past : undefined,
  }),
  loaderDeps: ({ search }) => ({ all: search.past === "all" }),
  loader: ({ deps }) => getPopupList({ data: deps }),
  head: () => title("Pop-ups"),
  component: PopupList,
});

type Row = { id: string; title: string; when: string; venue: string; phase: Parameters<typeof PhasePill>[0]["phase"] };

function PopupRow({ p, extra }: { p: Row; extra?: React.ReactNode }) {
  return (
    <li>
      <A className="row-link" href={`/admin/popups/${p.id}`}>
        <span className="row-icon">
          <Icon name="popups" />
        </span>
        <span className="row-text">
          <strong>{p.title}</strong>
          <span className="muted">
            {p.when} · {p.venue}
          </span>
          {extra}
          <PhasePill phase={p.phase} />
        </span>
        <Icon name="chevron" />
      </A>
    </li>
  );
}

function PopupList() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Pop-ups</h1>
        <Link className="btn primary" to="/popups/new">
          New pop-up
        </Link>
      </header>
      {v.current.length ? (
        <ul className="rows card">
          {v.current.map((p) => (
            <PopupRow
              key={p.id}
              p={p}
              extra={
                p.preordered ? (
                  <span className="muted">
                    {p.preordered.held} of {p.preordered.of} pre-ordered
                  </span>
                ) : null
              }
            />
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing coming up. Start a new pop-up as a draft.</p>
      )}
      {v.past.length ? (
        <>
          <h2 className="section-head">Past</h2>
          <ul className="rows card">
            {v.past.map((p) => (
              <PopupRow key={p.id} p={p} />
            ))}
          </ul>
          {!v.all && v.pastTotal > v.past.length ? (
            <p>
              <A className="tap" href="/admin/popups?past=all">
                Show all {v.pastTotal} past pop-ups
              </A>
            </p>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
