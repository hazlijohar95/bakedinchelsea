import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { NAV_GROUPS, navFor } from "../../../worker/admin/shared/ui.js";
import { Icon } from "../../components/Icon";
import { Page, title } from "../../components/Page";
import { SignOut } from "../../components/sign-out";
import { A } from "../../components/ui";

// The phone's way to the screens she opens weekly or less.

export const Route = createFileRoute("/_shell/more")({
  staticData: { section: "more" },
  head: () => title("More"),
  component: More,
});

const shell = getRouteApi("/_shell");

function More() {
  const { badges, popupOnly } = shell.useLoaderData();
  const waiting = badges.requests ?? 0;
  const rare = navFor(popupOnly).filter((n) => n.place === "rare");
  return (
    <Page>
      <header className="page-head">
        <h1>More</h1>
      </header>
      {NAV_GROUPS.map((group) => (
        <section className="more-group" key={group} aria-labelledby={`more-${group}`}>
          <h2 className="day-head" id={`more-${group}`}>
            {group}
          </h2>
          <ul className="rows">
            {rare
              .filter((n) => n.group === group)
              .map((n) => (
                <li key={n.id}>
                  <A className="row-link" href={n.href}>
                    <span className="row-icon">
                      <Icon name={n.id} />
                    </span>
                    <span className="row-text">
                      <strong>{n.label}</strong>
                    </span>
                    {n.id === "requests" && waiting ? <span className="count is-waiting">{waiting}</span> : null}
                    <Icon name="chevron" />
                  </A>
                </li>
              ))}
          </ul>
        </section>
      ))}
      <SignOut className="after" button="btn small" />
    </Page>
  );
}
