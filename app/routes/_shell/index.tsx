import { createFileRoute, Link } from "@tanstack/react-router";
import type { InboxItem } from "../../../worker/admin/inbox.js";
import { dayName } from "../../../worker/admin/orders.js";
import { cakeCount, type PopupDay, timeline } from "../../../worker/admin/today.js";
import { count } from "../../../worker/admin/ui.js";
import { longDate, shortDate } from "../../../worker/domain/dates.js";
import { BakingList } from "../../components/bake";
import { Icon } from "../../components/Icon";
import { PickupCard, useOrderNotice } from "../../components/order";
import { Page, title, useQuery } from "../../components/Page";
import { A, Calm } from "../../components/ui";
import { getToday } from "../../server/today";

export const Route = createFileRoute("/_shell/")({
  staticData: { section: "today" },
  loader: () => getToday(),
  head: () => title("Today"),
  component: Today,
});

const clockFormat = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
/** "2:00 pm". */
const clock = (iso: string) => clockFormat.format(new Date(iso));

function InboxRow({ item }: { item: InboxItem }) {
  return (
    <li>
      <A className={`row-link ${item.tone}`} href={item.href}>
        <span className="row-mark" aria-hidden="true">
          {item.tone === "problem" ? "!" : ""}
        </span>
        <span className="row-text">
          <strong>{item.title}</strong>
          <span className="muted">{item.detail}</span>
        </span>
        <Icon name="chevron" />
      </A>
    </li>
  );
}

function PopupCard({ popup, today }: { popup: PopupDay; today: string }) {
  return (
    <article className="popup-today">
      <div>
        <h3>
          <A href={`/admin/popups/${popup.id}`}>{popup.title}</A>
        </h3>
        <p className="muted">
          {dayName(popup.date, today)}, {clock(popup.startsAt)}–{clock(popup.endsAt)} · {popup.collected} of{" "}
          {count(popup.passes, "pass", "passes")} collected
        </p>
      </div>
      <A className={popup.date === today ? "btn primary" : "btn"} href={`/admin/popups/${popup.id}/door`}>
        Door mode
      </A>
    </article>
  );
}

function Today() {
  const v = Route.useLoaderData();
  const query = useQuery();
  const acted = v.collecting.find((o) => o.id === query.get("o"));
  const notice = useOrderNotice(acted, acted ? `/admin#o-${acted.id}` : "/admin");
  const waiting = v.collecting.filter((o) => o.status !== "collected").length;
  return (
    // The page lands on the card she acted on, so the card carries the message and the top of the page stays quiet.
    <Page flash={notice ? null : undefined}>
      <h1>{longDate(v.today)}</h1>
      {v.collecting.length ? (
        <p className="lede">
          <a href="#collecting">{count(v.collecting.length, "collection")} today</a> ·{" "}
          {waiting ? `${waiting} still to hand over` : "all handed over"}
        </p>
      ) : null}
      {!v.settings.ordersOpen ? (
        <p className="notice is-warning">
          <strong>Everything is paused.</strong> Customers can't pay for cakes or pop-up slices.{" "}
          <A href="/admin/settings">Resume in Settings</A>
        </p>
      ) : v.settings.cakeOrders === "soon" ? (
        <p className="notice">
          <strong>Cake orders open soon.</strong> Customers can look around but not pay yet.{" "}
          <A href="/admin/settings">Open them in Settings</A>
        </p>
      ) : null}
      <div className="today">
        <div className="today-main">
          <section aria-labelledby="needs">
            <h2 className="section-head" id="needs">
              Needs you{v.inbox.length ? <span className="count is-waiting">{v.inbox.length}</span> : null}
            </h2>
            {v.inbox.length ? (
              <ul className="rows">
                {v.inbox.map((item) => (
                  <InboxRow key={`${item.href}${item.title}`} item={item} />
                ))}
              </ul>
            ) : (
              <Calm check>Nothing needs you right now.</Calm>
            )}
          </section>
          <section aria-labelledby="collecting">
            <h2 className="section-head" id="collecting">
              Collecting today
              {v.collecting.length ? <span className="muted"> {count(cakeCount(v.collecting), "cake")}</span> : null}
            </h2>
            {v.collecting.length ? (
              timeline(v.collecting, v.settings).map((slot) => (
                <div className="slot" key={slot.label}>
                  <h3 className="slot-time">{slot.label}</h3>
                  <div className="slot-orders">
                    {slot.orders.map((o) => (
                      <PickupCard
                        key={o.id}
                        order={o}
                        back="/admin"
                        settings={v.settings}
                        today={v.today}
                        notice={o.id === acted?.id ? notice : null}
                      />
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <Calm>
                No collections today.
                {v.nextDay
                  ? ` The next one is ${dayName(v.nextDay, v.today) === "Tomorrow" ? "tomorrow" : `on ${shortDate(v.nextDay)}`}.`
                  : ""}
              </Calm>
            )}
          </section>
          {v.popups.length ? (
            <section aria-labelledby="popups">
              <h2 className="section-head" id="popups">
                Pop-ups
              </h2>
              {v.popups.map((p) => (
                <PopupCard key={p.id} popup={p} today={v.today} />
              ))}
            </section>
          ) : null}
          {v.news ? (
            <ul className="rows news">
              <InboxRow item={v.news} />
            </ul>
          ) : null}
        </div>
        <section className="today-side" aria-labelledby="bake">
          <h2 className="section-head" id="bake">
            Bake next
          </h2>
          {v.bake.length ? (
            v.bake.map(({ date, list }) => (
              <div className="bake-day" key={date}>
                <h3>
                  <A href={`/admin/calendar/${date}`}>{dayName(date, v.today)}</A>{" "}
                  <span className="muted">{count(list.cakes, "cake")}</span>
                </h3>
                <BakingList list={list} settings={v.settings} />
              </div>
            ))
          ) : (
            <Calm>Nothing to bake yet. Paid orders show up here.</Calm>
          )}
          <p className="after">
            <Link className="tap" to="/calendar">
              See the calendar
            </Link>
          </p>
        </section>
      </div>
    </Page>
  );
}
