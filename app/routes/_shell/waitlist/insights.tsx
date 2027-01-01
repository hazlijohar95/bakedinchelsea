import { createFileRoute, Link } from "@tanstack/react-router";
import { count } from "../../../../worker/admin/ui.js";
import { Icon } from "../../../components/Icon";
import { Bars, broughtText, FriendDots, SignupChart } from "../../../components/insights";
import { Page, title } from "../../../components/Page";
import { A, Calm } from "../../../components/ui";
import { getWaitlistInsights } from "../../../server/waitlist";

type Search = { w?: string };

export const Route = createFileRoute("/_shell/waitlist/insights")({
  staticData: { section: "waitlist" },
  validateSearch: (search: Record<string, unknown>): Search => ({
    w: typeof search.w === "string" && search.w ? search.w : undefined,
  }),
  loaderDeps: ({ search }) => ({ w: search.w }),
  loader: ({ deps }) => getWaitlistInsights({ data: deps }),
  head: () => title("Waitlist insights"),
  component: Insights,
});

type View = Awaited<ReturnType<typeof getWaitlistInsights>>;

/** Who brings friends, and whether those friends are as keen as everyone else. */
function Referrals({ v }: { v: View }) {
  const r = v.referrals;
  return (
    <section className="card" aria-labelledby="referrals">
      <h2 id="referrals">Referrals</h2>
      {r.joined ? (
        <>
          <p className="wl-say">
            <strong>{count(r.referrers, "person", "people")}</strong> brought{" "}
            <strong>{count(r.joined, "friend")}</strong>, {r.share}% of all signups.
            {r.bought ? ` ${r.bought} of those friends have pre-ordered.` : ""}
          </p>
          <div className="wl-demand">
            <div>
              <h3 className="wl-h3">Top referrers</h3>
              <ol className="rows">
                {r.top.map((e) => (
                  <li key={e.id}>
                    <A className="row-link" href={`/admin/waitlist/${e.id}`}>
                      <span className="row-text">
                        <strong>{e.name}</strong>
                        <FriendDots brought={e.brought} />
                        <span className="muted">{broughtText(e.brought)}</span>
                      </span>
                      <Icon name="chevron" />
                    </A>
                  </li>
                ))}
              </ol>
              <Link className="tap" to="/waitlist" search={{ w: v.waitlist.id, show: "referrers" }}>
                {r.referrers > r.top.length ? `View all ${r.referrers} referrers` : "View in the waitlist"}
              </Link>
            </div>
            <div>
              <h3 className="wl-h3">Email confirmed</h3>
              <Bars
                label="Email confirmed"
                items={[
                  { label: "Joined by referral link", count: `${r.confirmed}%`, share: r.confirmed },
                  { label: "Other signups", count: `${r.othersConfirmed}%`, share: r.othersConfirmed },
                ]}
              />
              {r.withoutLink ? (
                <p className="muted wl-note">
                  {count(r.withoutLink, "more person", "more people")} heard from a friend but didn't use a referral
                  link, so nobody is credited.
                </p>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <p className="muted">
          No referrals yet. Everyone who confirms their email gets a referral link to share with friends.
        </p>
      )}
    </section>
  );
}

function Insights() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <p className="crumb">
        <Link to="/waitlist" search={{ w: v.waitlist.id }} activeOptions={{ exact: true }}>
          {v.waitlist.title} waitlist
        </Link>
      </p>
      <header className="room is-blush">
        <h1>Insights</h1>
        <ul className="figures">
          {v.steps.map((s) => (
            <li key={s.label}>
              <strong>{s.count}</strong> {s.label}
            </li>
          ))}
        </ul>
      </header>
      {v.joined ? (
        <>
          <section className="card" aria-labelledby="signups">
            <h2 id="signups">Signups</h2>
            <SignupChart hours={v.hours} days={v.days} open={v.open} key={v.waitlist.id} />
          </section>
          <Referrals v={v} />
          <section className="card" aria-labelledby="responses">
            <h2 id="responses">Responses</h2>
            <p className="wl-say">
              <strong>{count(v.slices, "slice")}</strong> requested.
            </p>
            <div className="wl-demand">
              <div>
                <h3 className="wl-h3">Flavours</h3>
                <Bars items={v.flavours} label="Flavours chosen" />
              </div>
              <div>
                <h3 className="wl-h3">Source</h3>
                <Bars items={v.sources} label="Signup source" />
              </div>
              {v.been.length ? (
                <div>
                  <h3 className="wl-h3">Previous customers</h3>
                  <Bars items={v.been} label="Previous customers" />
                </div>
              ) : null}
              {v.campaigns.length ? (
                <div>
                  <h3 className="wl-h3">Campaign links</h3>
                  <Bars items={v.campaigns} label="Campaign links" />
                </div>
              ) : null}
            </div>
          </section>
          <p>
            <a className="btn" href={`/admin/waitlist/${v.waitlist.id}/export.csv`} download>
              Export CSV
            </a>
          </p>
        </>
      ) : (
        <Calm>No signups yet.</Calm>
      )}
    </Page>
  );
}
