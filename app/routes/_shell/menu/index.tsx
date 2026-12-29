import { createFileRoute, Link } from "@tanstack/react-router";
import type { MenuRow } from "../../../../worker/admin/menu.js";
import { ActionForm } from "../../../components/forms";
import { Icon } from "../../../components/Icon";
import { Thumb } from "../../../components/menu";
import { Page, title } from "../../../components/Page";
import { Calm } from "../../../components/ui";
import { getMenu, moveCake } from "../../../server/menu";

export const Route = createFileRoute("/_shell/menu/")({
  staticData: { section: "menu" },
  loader: () => getMenu(),
  head: () => title("Menu"),
  component: Menu,
});

/** Shown or hidden cakes, each with arrows on its left that move it up, down or to the top. */
function Rows({ rows }: { rows: MenuRow[] }) {
  return (
    <ul className="rows">
      {rows.map((p, i) => (
        <li className="setup-menu-row" id={`p-${p.slug}`} key={p.slug}>
          {rows.length > 1 ? (
            <ActionForm action={moveCake} hidden={{ slug: p.slug }} className="setup-moves">
              <button
                type="submit"
                className="btn small quiet"
                name="dir"
                value="top"
                aria-label={`Move ${p.name} to the top`}
                title="Move to the top"
                disabled={i === 0}
              >
                <Icon name="top" />
              </button>
              <button
                type="submit"
                className="btn small quiet"
                name="dir"
                value="up"
                aria-label={`Move ${p.name} up`}
                disabled={i === 0}
              >
                <Icon name="up" />
              </button>
              <button
                type="submit"
                className="btn small quiet"
                name="dir"
                value="down"
                aria-label={`Move ${p.name} down`}
                disabled={i === rows.length - 1}
              >
                <Icon name="down" />
              </button>
            </ActionForm>
          ) : null}
          <Link className="row-link" to="/menu/$slug" params={{ slug: p.slug }}>
            {p.cover ? <Thumb stem={p.cover} /> : <span className="thumb-empty" />}
            <span className="row-text">
              <strong>{p.name}</strong>
              {p.unsold ? (
                <span className="warn">Not in the shop: it needs a price</span>
              ) : (
                <span className="muted">{p.prices}</span>
              )}
            </span>
            <Icon name="chevron" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Menu() {
  const { shown, hidden } = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Menu</h1>
        <Link className="btn primary" to="/menu/new">
          Add a cake
        </Link>
      </header>
      {shown.length + hidden.length === 0 ? (
        <Calm>No cakes yet. Add the first one to open the shop.</Calm>
      ) : (
        <>
          <h2 className="section-head">On the menu</h2>
          {shown.length ? <Rows rows={shown} /> : <Calm>Every cake is hidden, so customers see an empty menu.</Calm>}
          {hidden.length ? (
            <>
              <h2 className="section-head">Hidden</h2>
              <Rows rows={hidden} />
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}
