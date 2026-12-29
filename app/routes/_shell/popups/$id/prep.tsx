import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { Page, title } from "../../../../components/Page";
import { TableScroll } from "../../../../components/popups";
import { getPrep } from "../../../../server/popups";

// The prep list, to print: slices to set aside per flavour, and with collection windows, each window's passes.

export const Route = createFileRoute("/_shell/popups/$id/prep")({
  staticData: { section: "popups" },
  loader: async ({ params }) => {
    const v = await getPrep({ data: { id: params.id } });
    if (!v) throw notFound();
    return v;
  },
  head: ({ loaderData }) => title(loaderData ? `Prep list · ${loaderData.popup.title}` : "Prep list"),
  component: Prep,
});

function PassRows({ passes }: { passes: { id: string; name: string; lines: string }[] }) {
  return (
    <table className="popup-table prep-table">
      <thead>
        <tr>
          <th scope="col">Pass</th>
          <th scope="col">Name</th>
          <th scope="col">Slices</th>
          <th scope="col">
            <span className="sr-only">Handed over</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {passes.map((x) => (
          <tr key={x.id}>
            <td className="nowrap">{x.id}</td>
            <td>{x.name}</td>
            <td>{x.lines}</td>
            <td className="prep-tick" aria-hidden="true" />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Prep() {
  const v = Route.useLoaderData();
  return (
    <Page>
      <p className="crumb">
        <Link to="/popups/$id" params={{ id: v.popup.id }} activeOptions={{ exact: true }}>
          {v.popup.title}
        </Link>
      </p>
      <header className="page-head">
        <h1>Prep list</h1>
        <button className="btn no-print" type="button" data-print onClick={() => window.print()}>
          Print
        </button>
      </header>
      <p className="lede spaced">
        <span>{v.popup.title}</span>
        <span>{v.when}</span>
        <span>{v.popup.venue}</span>
      </p>
      <section className="card stack prep">
        <h2>By flavour</h2>
        <TableScroll label="Slices by flavour">
          <table className="popup-table">
            <thead>
              <tr>
                <th scope="col">Flavour</th>
                <th scope="col" className="num">
                  On paid passes
                </th>
                {v.unpaid ? (
                  <th scope="col" className="num">
                    Held, not paid
                  </th>
                ) : null}
                <th scope="col" className="num">
                  Cut
                </th>
                <th scope="col" className="num">
                  For walk-ins
                </th>
              </tr>
            </thead>
            <tbody>
              {v.flavours.map((f) => (
                <tr key={f.name}>
                  <th scope="row">{f.name}</th>
                  <td className="num">
                    <strong>{f.paid}</strong>
                  </td>
                  {v.unpaid ? <td className="num">{f.unpaid}</td> : null}
                  <td className="num">{f.stock}</td>
                  <td className="num">{f.left}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        {v.unpaid ? (
          <p className="hint">
            Held slices belong to checkouts still being paid. If one isn't paid in time, its slices go back to walk-ins.
          </p>
        ) : null}
      </section>
      {v.windows ? (
        v.windows.map((w) => (
          <section className="card stack prep" key={w.label}>
            <h2>{w.label}</h2>
            <p className="muted">{w.flavours}</p>
            <PassRows passes={w.passes} />
          </section>
        ))
      ) : v.passes.length ? (
        <section className="card stack prep">
          <h2>Passes</h2>
          <PassRows passes={v.passes} />
        </section>
      ) : (
        <p className="muted">No passes yet.</p>
      )}
    </Page>
  );
}
