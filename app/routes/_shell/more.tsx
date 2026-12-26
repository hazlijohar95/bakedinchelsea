import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { ABOUT, RARE } from "../../../worker/admin/ui.js";
import { Icon } from "../../components/Icon";
import { Page, title } from "../../components/Page";
import { A } from "../../components/ui";

// The phone's way to the screens she opens weekly or less.

export const Route = createFileRoute("/_shell/more")({
  staticData: { section: "more" },
  head: () => title("More"),
  component: More,
});

const shell = getRouteApi("/_shell");

function More() {
  const waiting = shell.useLoaderData().requests ?? 0;
  return (
    <Page>
      <header className="page-head">
        <h1>More</h1>
      </header>
      <ul className="rows">
        {RARE.map((n) => (
          <li key={n.id}>
            <A className="row-link" href={n.href}>
              <span className="row-icon">
                <Icon name={n.id} />
              </span>
              <span className="row-text">
                <strong>{n.label}</strong>
                <span className="muted">{ABOUT[n.id]}</span>
              </span>
              {n.id === "requests" && waiting ? <span className="count is-waiting">{waiting}</span> : null}
              <Icon name="chevron" />
            </A>
          </li>
        ))}
      </ul>
      <form className="after" method="post" action="/admin/logout">
        <button type="submit" className="btn small">
          Sign out
        </button>
      </form>
    </Page>
  );
}
