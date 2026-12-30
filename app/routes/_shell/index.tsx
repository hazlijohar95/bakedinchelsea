import { createFileRoute } from "@tanstack/react-router";
import type { InboxItem } from "../../../worker/admin/inbox.js";
import { dayName } from "../../../worker/admin/orders.js";
import { type Launch, type PopupDay, timeline } from "../../../worker/admin/today.js";
import { count, STATUS_LABEL } from "../../../worker/admin/ui.js";
import { longDate, shortMoment } from "../../../worker/domain/dates.js";
import { EMAIL_HOLD_MS } from "../../../worker/result.js";
import { Icon } from "../../components/Icon";
import { PickupCard, StartAll, useOrderNotice } from "../../components/order";
import { Page, title, useQuery } from "../../components/Page";
import { A, Calm, Help } from "../../components/ui";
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

function PopupRow({ popup }: { popup: PopupDay }) {
  return (
    <article className="pickup">
      <div className="pickup-what">
        <h4>
          <A href={`/admin/popups/${popup.id}`}>{popup.title}</A>
        </h4>
        <p className="muted">
          {popup.collected} of {count(popup.passes, "pass", "passes")} collected
        </p>
      </div>
      <div className="pickup-actions">
        <A className="btn small" href={`/admin/popups/${popup.id}/door`}>
          Door mode
        </A>
      </div>
    </article>
  );
}

type TodayData = Awaited<ReturnType<typeof getToday>>;

/** The shop put away, or cake orders not open yet, with the way to change it. A shop taking orders needs no saying, and a pause has its own notice. */
function OpeningSoon({ settings }: { settings: TodayData["settings"] }) {
  if (settings.website === "popup")
    return (
      <A className="shop-status" href="/admin/settings">
        The website shows just the pop-up
        <Icon name="chevron" />
      </A>
    );
  if (!settings.ordersOpen || settings.cakeOrders !== "soon") return null;
  return (
    <A className="shop-status" href="/admin/settings">
      Cake orders open soon
      <Icon name="chevron" />
    </A>
  );
}

/** The steps an order goes through on its day, in order. */
const STAGES = ["paid", "baking", "ready", "collected"] as const;

/** How far along the day is: how many orders stand at each step, in the words the rows below use. */
function Stages({ orders }: { orders: TodayData["collecting"] }) {
  return (
    <ul className="figures">
      {STAGES.map((stage) => {
        const n = orders.filter((o) => o.status === stage).length;
        return (
          <li key={stage}>
            <strong>{n}</strong> {STATUS_LABEL[stage].toLowerCase()}
          </li>
        );
      })}
    </ul>
  );
}

/** The run-up to the next pop-up: its numbers now, and the dates still to come. */
function RunUp({ launch }: { launch: Launch }) {
  return (
    <section aria-labelledby="launch">
      <h2 className="section-head" id="launch">
        {launch.title}
        <A className="section-link" href={`/admin/popups/${launch.id}`}>
          Open
        </A>
      </h2>
      {launch.figures.length ? (
        <ul className="figures">
          {launch.figures.map((f) => (
            <li key={f.label}>
              <strong>{f.n}</strong> {f.label}
            </li>
          ))}
        </ul>
      ) : null}
      <dl className="facts">
        {launch.ahead.map((m) => (
          <div key={m.what}>
            <dt>{m.what}</dt>
            <dd>{shortMoment(m.at)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** What the banner says on a day with no cakes: when the next are, or how far off the pop-up is. */
function quietDay({ nextDay, launch, today }: TodayData) {
  const next = nextDay ? dayName(nextDay, today) : null;
  if (!next && launch) return `${launch.title} is ${launch.days === 1 ? "tomorrow" : `in ${launch.days} days`}.`;
  return `No cakes to hand over today.${next ? ` The next is ${next === "Tomorrow" ? "tomorrow" : `on ${next}`}.` : ""}`;
}

/** The top of the day: the date, how far along it is, and whether the shop is open, in the shop's yellow room. */
function DayBanner({ v }: { v: TodayData }) {
  return (
    <header className="room">
      <OpeningSoon settings={v.settings} />
      <h1>{longDate(v.today)}</h1>
      {v.collecting.length ? <Stages orders={v.collecting} /> : <p>{quietDay(v)}</p>}
      <img src="/assets/art/cakes/chocolate-berries.svg" alt="" />
    </header>
  );
}

/** Problems and work waiting, each written as the thing to do. */
function ToSortOut({ inbox }: { inbox: InboxItem[] }) {
  return (
    <section className={inbox.length ? "today-sort is-waiting" : "today-sort"} aria-labelledby="needs">
      <h2 className="section-head" id="needs">
        To sort out
      </h2>
      {inbox.length ? (
        <ul className="rows">
          {inbox.map((item) => (
            <InboxRow key={`${item.href}${item.title}`} item={item} />
          ))}
        </ul>
      ) : (
        <Calm check>Nothing right now.</Calm>
      )}
    </section>
  );
}

/** The days after today with something on them: what to bake, and a pop-up tomorrow that has no section of its own. */
function ComingUp({ v }: { v: TodayData }) {
  const bake = v.bake.filter((day) => day.date !== v.today).slice(0, 3);
  const popups = v.popups.filter((p) => p.date !== v.today && p.id !== v.launch?.id);
  return (
    <section className="today-next" aria-labelledby="next">
      <h2 className="section-head" id="next">
        Coming up
      </h2>
      {bake.length || popups.length ? (
        <ul className="rows">
          {popups.map((p) => (
            <li key={p.id}>
              <A className="row-link" href={`/admin/popups/${p.id}`}>
                <span className="row-text">
                  <strong>
                    {dayName(p.date, v.today)} <span className="muted">pop-up, {clock(p.startsAt)}</span>
                  </strong>
                  <span className="muted">{p.title}</span>
                </span>
                <Icon name="chevron" />
              </A>
            </li>
          ))}
          {bake.map(({ date, list }) => (
            <li key={date}>
              <A className="row-link" href={`/admin/calendar/${date}`}>
                <span className="row-text">
                  <strong>
                    {dayName(date, v.today)}{" "}
                    <span className="muted">
                      {count(list.cakes, "cake")} to bake
                      {list.plaques.length ? `, ${count(list.plaques.length, "plaque")}` : ""}
                    </span>
                  </strong>
                  <span className="muted">{list.rows.map((r) => `${r.qty}× ${r.name} ${r.sizeLabel}`).join(", ")}</span>
                </span>
                <Icon name="chevron" />
              </A>
            </li>
          ))}
        </ul>
      ) : (
        <Calm>Nothing booked yet. Paid orders show up here.</Calm>
      )}
    </section>
  );
}

function Today() {
  const v = Route.useLoaderData();
  const query = useQuery();
  const acted = v.collecting.find((o) => o.id === query.get("o"));
  const notice = useOrderNotice(acted, acted ? `/admin#o-${acted.id}` : "/admin");
  const popups = v.popups.filter((p) => p.date === v.today);
  const busy = v.collecting.length > 0 || popups.length > 0;
  const runUp = v.launch ? <RunUp launch={v.launch} /> : null;
  return (
    // The page lands on the order she acted on, so that carries the message and the top of the page stays quiet.
    <Page flash={notice ? null : undefined}>
      <DayBanner v={v} />
      {v.settings.ordersOpen ? null : (
        <p className="notice is-warning">
          <strong>Everything is paused.</strong> Customers can't pay for cakes or pop-up slices.{" "}
          <A href="/admin/settings">Resume in Settings</A>
        </p>
      )}
      {v.inbox.length ? (
        <a className="today-waiting" href="#needs">
          <strong>{count(v.inbox.length, "thing")}</strong> to sort out
          <Icon name="down" />
        </a>
      ) : null}
      <div className="today">
        {/* The day's own work leads. On a day without any, the run-up to the pop-up does. */}
        <div className="today-main">
          {busy ? null : runUp}
          <section aria-labelledby="collecting">
            <h2 className="section-head" id="collecting">
              Today
              {v.collecting.some((o) => o.status !== "collected") ? (
                <Help id="help-today" about="the emails customers get">
                  Marking an order ready or collected emails the customer {EMAIL_HOLD_MS / 1000} seconds later, so you
                  can undo a slip.
                </Help>
              ) : null}
              {v.news ? (
                <A className="section-link" href={v.news.href}>
                  {v.news.title}
                </A>
              ) : null}
              {v.collecting.length ? (
                <A className="section-link" href={`/admin/calendar/${v.today}`}>
                  Baking list
                </A>
              ) : null}
            </h2>
            <StartAll orders={v.collecting} day="today" back="/admin" />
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
            ) : popups.length ? null : (
              <Calm>Nothing on today.</Calm>
            )}
            {popups.map((p) => (
              <div className="slot" key={p.id}>
                <h3 className="slot-time">{clock(p.startsAt)}</h3>
                <div className="slot-orders">
                  <PopupRow popup={p} />
                </div>
              </div>
            ))}
          </section>
          {busy ? runUp : null}
        </div>
        <ToSortOut inbox={v.inbox} />
        <ComingUp v={v} />
      </div>
    </Page>
  );
}
