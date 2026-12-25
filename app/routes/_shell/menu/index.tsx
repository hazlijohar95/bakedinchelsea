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

/** Shown or hidden cakes, each with arrows that swap it with its neighbour. */
function Rows({ rows }: { rows: MenuRow[] }) {
  return (
    <ul className="rows card">
      {rows.map((p, i) => (
        <li className="setup-menu-row" id={`p-${p.slug}`} key={p.slug}>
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
          {rows.length > 1 ? (
            <ActionForm action={moveCake} hidden={{ slug: p.slug }} className="setup-moves">
              <button
                type="submit"
                className="btn small soft"
                name="dir"
                value="up"
                aria-label={`Move ${p.name} up`}
                disabled={i === 0}
              >
                ↑
              </button>
              <button
                type="submit"
                className="btn small soft"
                name="dir"
                value="down"
                aria-label={`Move ${p.name} down`}
                disabled={i === rows.length - 1}
              >
                ↓
              </button>
            </ActionForm>
          ) : null}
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
          <h2 className="section-head">
            On the menu <span className="muted">{shown.length}</span>
          </h2>
          {shown.length ? (
            <>
              <p className="hint">In the order customers see them. Use the arrows to move a cake.</p>
              <Rows rows={shown} />
            </>
          ) : (
            <Calm>Every cake is hidden, so customers see an empty menu.</Calm>
          )}
          {hidden.length ? (
            <>
              <h2 className="section-head">
                Hidden <span className="muted">{hidden.length}</span>
              </h2>
              <Rows rows={hidden} />
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}
