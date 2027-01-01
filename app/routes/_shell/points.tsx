import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { pointsText, worthSen } from "../../../site/js/shop/points.js";
import { percentBack, QUIET_MONTHS, SALES_MONTHS } from "../../../worker/admin/shared/points.js";
import { WEEK } from "../../../worker/admin/shared/settings.js";
import { count } from "../../../worker/admin/shared/ui.js";
import { dayMonthYear } from "../../../worker/domain/dates.js";
import { rm } from "../../../worker/domain/money.js";
import { POINTS_BOUNDS } from "../../../worker/domain/settings.js";
import { ActionForm, Field, MoneyInput } from "../../components/forms";
import { Icon } from "../../components/Icon";
import { Page, title } from "../../components/Page";
import { A, Calm, Help } from "../../components/ui";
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
    <section className={`panel setup-switch ${rules.on ? "is-open" : "is-soon"}`} aria-label="Points status">
      <p className="setup-state">
        {rules.on ? (
          <>
            <strong>Points enabled.</strong> Earned on collection, redeemed at checkout.
          </>
        ) : (
          <>
            <strong>Points disabled.</strong> Hidden from customers.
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
                ? "Disable points? Customers can't view or redeem points until you enable them again. Balances are kept."
                : `Enable points? New orders earn ${percentBack(rules.perTen)}% back in points. Existing orders don't earn points.`
            }
          >
            {rules.on ? "Disable points" : "Enable points"}
          </button>
        </ActionForm>
      </div>
    </section>
  );
}

function ComingBack({ v }: { v: PointsData }) {
  const share = v.salesSen ? Math.round((v.returningSen / v.salesSen) * 100) : 0;
  return (
    <section className="card" aria-labelledby="back-h">
      <h2 id="back-h">Repeat customers</h2>
      <ul className="figures">
        <li>
          <strong>
            {v.repeat} of {v.customers}
          </strong>{" "}
          customers ordered again
        </li>
        <li>
          <strong>{rm(v.returningSen)}</strong> revenue in the last {SALES_MONTHS} months ({share}% of sales)
        </li>
      </ul>
      <p>
        <A className="tap" href="/admin/customers?show=regulars">
          View repeat customers
        </A>
      </p>
    </section>
  );
}

function Balances({ v }: { v: PointsData }) {
  return (
    <section className="card" aria-labelledby="points-h">
      <h2 id="points-h">Points balance</h2>
      <ul className="figures">
        <li>
          <strong>{rm(worthSen(v.owed))}</strong> outstanding across {count(v.holders, "customer")}
        </li>
        <li>
          <strong>{rm(worthSen(v.spent))}</strong> redeemed in the last {SALES_MONTHS} months
        </li>
        <li>
          <strong>{rm(worthSen(v.earned))}</strong> earned in the last {SALES_MONTHS} months
        </li>
      </ul>
    </section>
  );
}

function Quiet({ people }: { people: PointsData["quiet"] }) {
  return (
    <section className="card" aria-labelledby="quiet-h">
      <h2 id="quiet-h">Inactive for {QUIET_MONTHS}+ months</h2>
      {people.length ? (
        <ul className="rows">
          {people.map((p) => (
            <li key={p.id}>
              <A className="row-link" href={`/admin/customers/${p.id}`}>
                <span className="row-text">
                  <strong>{p.name}</strong>
                  <span>
                    {count(p.orders, "order")}, {rm(p.spentSen)}
                    {p.points ? `, ${pointsText(p.points)} available` : ""}
                  </span>
                  <span className="muted">Last collected {dayMonthYear(p.last)}</span>
                </span>
                <Icon name="chevron" />
              </A>
            </li>
          ))}
        </ul>
      ) : (
        <Calm check>No inactive customers.</Calm>
      )}
    </section>
  );
}

function Rules({ rules, cakes }: { rules: PointsData["rules"]; cakes: PointsData["cakes"] }) {
  const [perTen, setPerTen] = useState(rules.perTen);
  return (
    <ActionForm action={savePoints} className="stack" noValidate>
      <section className="card stack">
        <div className="with-help">
          <h2>Rules</h2>
          <Help id="help-rules" about="points rules">
            1 point = 5 sen. Changes apply to new orders only.
          </Help>
        </div>
        <Field
          label="Points earned per RM10"
          name="perTen"
          className="narrow"
          hint={perTen > 0 ? `Equivalent to ${percentBack(perTen)}% back` : undefined}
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
          label="Points expiry (months)"
          name="expiryMonths"
          className="narrow"
          help="Counted from the customer's last points activity. Enter 0 for no expiry. Changes apply from each customer's next order."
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
          label="Maximum redemption per order (%)"
          name="maxPercent"
          className="narrow"
          help="Points can't cover the full total: every order needs a CHIP payment."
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
          label="Minimum order value to redeem"
          name="minOrder"
          className="narrow"
          help="Leave blank for no minimum."
        >
          {(control) => (
            <MoneyInput control={control} defaultValue={rules.minOrderSen ? String(rules.minOrderSen / 100) : ""} />
          )}
        </Field>
      </section>
      <section className="card stack">
        <div className="with-help">
          <h2>Double points</h2>
          <Help id="help-double" about="double points">
            Applies to the selected days and cakes. Offers don't stack: the maximum is 2×.
          </Help>
        </div>
        <fieldset className="field">
          <legend>Collection days</legend>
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
          <legend>Cakes</legend>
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
        <div className="choices with-help">
          <label className="choice">
            <input type="checkbox" name="doubleBirthday" defaultChecked={rules.doubleBirthday} />{" "}
            <span>Customer's birthday month</span>
          </label>
          <Help id="help-birthday" about="birthday months">
            Requires a birthday saved to the customer's account at least 30 days earlier, and an order placed while
            signed in.
          </Help>
        </div>
      </section>
      <div className="save-bar">
        <button type="submit" className="btn primary">
          Save changes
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
