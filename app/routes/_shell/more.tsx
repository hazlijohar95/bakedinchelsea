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
      <h1>More</h1>
      <ul className="rows card">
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
              {n.id === "requests" && waiting ? <span className="count">{waiting}</span> : null}
              <Icon name="chevron" />
            </A>
          </li>
        ))}
      </ul>
      <form className="after" method="post" action="/admin/logout">
        <button type="submit" className="btn soft">
          Sign out
        </button>
      </form>
    </Page>
  );
}
