import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { pointsText, worthSen } from "../../../site/js/shop/points.js";
import { percentBack, QUIET_MONTHS, SALES_MONTHS } from "../../../worker/admin/points.js";
import { WEEK } from "../../../worker/admin/settings.js";
import { count } from "../../../worker/admin/ui.js";
import { dayMonthYear } from "../../../worker/domain/dates.js";
import { rm } from "../../../worker/domain/money.js";
import { POINTS_BOUNDS } from "../../../worker/domain/settings.js";
import { ActionForm, Field, MoneyInput } from "../../components/forms";
import { Icon } from "../../components/Icon";
import { Page, title } from "../../components/Page";
import { A, Calm } from "../../components/ui";
import { getPoints, savePoints, setPointsOn } from "../../server/points";

export const Route = createFileRoute("/_shell/points")({
  staticData: { section: "points" },
  loader: () => getPoints(),
  head: () => title("Points"),
  component: Points,
});

type PointsData = Awaited<ReturnType<typeof getPoints>>;

function Switch({ rules }: { rules: PointsData["rules"] }) {
  return (
    <section className={`panel setup-switch ${rules.on ? "is-open" : "is-soon"}`} aria-label="Points on or off">
      <p className="setup-state">
        {rules.on ? (
          <>
            <strong>Points are on.</strong> Orders earn them once collected, and customers use them at checkout.
          </>
        ) : (
          <>
            <strong>Points are off.</strong> Customers don't see them, and new orders don't earn any.
          </>
        )}
      </p>
      <div className="row">
        <ActionForm action={setPointsOn} hidden={{ on: rules.on ? "0" : "1" }}>
          <button
            type="submit"
            className={rules.on ? "btn" : "btn primary"}
            data-confirm={
              rules.on
                ? "Turn points off? Customers can't see or use them until you turn them back on. Nobody's balance is removed."
                : `Turn points on? Every order placed from now on earns ${percentBack(rules.perTen)}% back in points.`
            }
          >
            {rules.on ? "Turn points off" : "Turn points on"}
          </button>
        </ActionForm>
      </div>
      {rules.on ? null : <p className="hint">Check the rules below first. Orders already placed don't earn any.</p>}
    </section>
  );
}

function ComingBack({ v }: { v: PointsData }) {
  const share = v.salesSen ? Math.round((v.returningSen / v.salesSen) * 100) : 0;
  return (
    <section className="card" aria-labelledby="back-h">
      <h2 id="back-h">Coming back</h2>
      <ul className="figures">
        <li>
          <strong>
            {v.repeat} of {v.customers}
          </strong>{" "}
          customers have bought more than once
        </li>
        <li>
          <strong>{rm(v.returningSen)}</strong> from returning customers in {SALES_MONTHS} months, {share}% of{" "}
          {rm(v.salesSen)}
        </li>
      </ul>
      <p>
        <A className="tap" href="/admin/customers?show=regulars">
          See the regulars
        </A>
      </p>
    </section>
  );
}

function Balances({ v }: { v: PointsData }) {
  return (
    <section className="card" aria-labelledby="points-h">
      <h2 id="points-h">Points</h2>
      <ul className="figures">
        <li>
          <strong>{rm(worthSen(v.owed))}</strong> waiting to be used: {pointsText(v.owed)},{" "}
          {count(v.holders, "customer")}
        </li>
        <li>
          <strong>{rm(worthSen(v.spent))}</strong> taken off orders in {SALES_MONTHS} months
        </li>
        <li>
          <strong>{rm(worthSen(v.earned))}</strong> earned in {SALES_MONTHS} months
        </li>
      </ul>
    </section>
  );
}

function Quiet({ people }: { people: PointsData["quiet"] }) {
  return (
    <section className="card" aria-labelledby="quiet-h">
      <h2 id="quiet-h">Haven't ordered in {QUIET_MONTHS} months</h2>
      {people.length ? (
        <>
          <p className="muted">Up to 20, the biggest spenders first. Open one to message them.</p>
          <ul className="rows">
            {people.map((p) => (
              <li key={p.id}>
                <A className="row-link" href={`/admin/customers/${p.id}`}>
                  <span className="row-text">
                    <strong>{p.name}</strong>
                    <span>
                      {count(p.orders, "order")}, {rm(p.spentSen)}
                      {p.points ? `, ${pointsText(p.points)} to use` : ""}
                    </span>
                    <span className="muted">Last collected {dayMonthYear(p.last)}</span>
                  </span>
                  <Icon name="chevron" />
                </A>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Calm check>Nobody has gone quiet.</Calm>
      )}
    </section>
  );
}

function Rules({ rules, cakes }: { rules: PointsData["rules"]; cakes: PointsData["cakes"] }) {
  const [perTen, setPerTen] = useState(rules.perTen);
  return (
    <ActionForm action={savePoints} className="stack" noValidate>
      <section className="card stack">
        <h2>The rules</h2>
        <p className="muted">
          A point is always worth 5 sen. A change here counts for orders placed after you save it. Orders already placed
          keep what they were promised.
        </p>
        <Field
          label="Points for every RM10 paid"
          name="perTen"
          className="narrow"
          hint={perTen > 0 ? `That gives back ${percentBack(perTen)}%.` : undefined}
        >
          {(control) => (
            <input
              type="number"
              inputMode="numeric"
              min={POINTS_BOUNDS.perTen.min}
              max={POINTS_BOUNDS.perTen.max}
              {...control}
              defaultValue={rules.perTen}
              onChange={(e) => setPerTen(e.currentTarget.valueAsNumber)}
            />
          )}
        </Field>
        <Field
          label="Months until they run out"
          name="expiryMonths"
          className="narrow"
          help="Counted from the last time someone earned or used points, so an order keeps all of them going. 0 means they never run out. A change counts for each customer from their next order."
        >
          {(control) => (
            <input
              type="number"
              inputMode="numeric"
              min={POINTS_BOUNDS.expiryMonths.min}
              max={POINTS_BOUNDS.expiryMonths.max}
              {...control}
              defaultValue={rules.expiryMonths}
            />
          )}
        </Field>
        <Field
          label="Most of an order points can pay, in %"
          name="maxPercent"
          className="narrow"
          help="Something is always left to pay, so the order still goes through CHIP."
        >
          {(control) => (
            <input
              type="number"
              inputMode="numeric"
              min={POINTS_BOUNDS.maxPercent.min}
              max={POINTS_BOUNDS.maxPercent.max}
              {...control}
              defaultValue={rules.maxPercent}
            />
          )}
        </Field>
        <Field
          label="Smallest order to use points on"
          name="minOrder"
          className="narrow"
          help="Leave it empty for any order."
        >
          {(control) => (
            <MoneyInput control={control} defaultValue={rules.minOrderSen ? String(rules.minOrderSen / 100) : ""} />
          )}
        </Field>
      </section>
      <section className="card stack">
        <h2>Double points</h2>
        <p className="muted">To fill a quiet day or get a new cake tried. An order never earns more than double.</p>
        <fieldset className="field">
          <legend>Cakes collected on</legend>
          <div className="choices">
            {WEEK.map(([n, label]) => (
              <label className="choice" key={n}>
                <input type="checkbox" name="doubleDay" value={n} defaultChecked={rules.doubleDays.includes(n)} />{" "}
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="field">
          <legend>These cakes</legend>
          <div className="choices">
            {cakes.map((cake) => (
              <label className="choice" key={cake.slug}>
                <input
                  type="checkbox"
                  name="doubleCake"
                  value={cake.slug}
                  defaultChecked={rules.doubleCakes.includes(cake.slug)}
                />{" "}
                <span>{cake.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="choices">
          <label className="choice">
            <input type="checkbox" name="doubleBirthday" defaultChecked={rules.doubleBirthday} />{" "}
            <span>Cakes collected in a customer's birthday month</span>
          </label>
        </div>
        <p className="hint">
          Only when they've saved their birthday in their account at least 30 days before, and order signed in.
        </p>
      </section>
      <div className="save-bar">
        <button type="submit" className="btn primary">
          Save rules
        </button>
      </div>
    </ActionForm>
  );
}

function Points() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <header className="page-head">
        <h1>Points</h1>
      </header>
      <Switch rules={v.rules} />
      <ComingBack v={v} />
      {v.rules.on || v.owed || v.earned ? <Balances v={v} /> : null}
      <Quiet people={v.quiet} />
      {/* Drawn afresh from what was saved. */}
      <Rules key={JSON.stringify(v.rules)} rules={v.rules} cakes={v.cakes} />
    </Page>
  );
}
