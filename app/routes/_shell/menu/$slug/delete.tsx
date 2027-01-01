import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ActionForm } from "../../../../components/forms";
import { Page, title } from "../../../../components/Page";
import { deleteCake, getDeleteCake, hideCake } from "../../../../server/menu";

export const Route = createFileRoute("/_shell/menu/$slug/delete")({
  staticData: { section: "menu" },
  loader: async ({ params }) => {
    const cake = await getDeleteCake({ data: { slug: params.slug } });
    if (!cake) throw notFound();
    return cake;
  },
  head: ({ loaderData }) => title(loaderData ? `Delete ${loaderData.name}` : "Menu"),
  component: DeleteCake,
});

function DeleteCake() {
  const { slug, name, shown, removable } = Route.useLoaderData();
  return (
    <Page>
      <p className="crumb">
        <Link to="/menu/$slug" params={{ slug }} activeOptions={{ exact: true }}>
          {name}
        </Link>
      </p>
      <h1>Delete {name}?</h1>
      {"slug" in removable ? (
        <>
          <p>
            This cake is hidden and has no orders. Deleting it removes its description, prices and photo selection. This
            action can't be undone.
          </p>
          <ActionForm action={deleteCake} hidden={{ slug }} className="row">
            <button type="submit" className="btn danger solid">
              Delete cake
            </button>
            <Link className="btn" to="/menu/$slug" params={{ slug }} activeOptions={{ exact: true }}>
              Cancel
            </Link>
          </ActionForm>
        </>
      ) : (
        <>
          <p>{removable.why}</p>
          {shown ? (
            <ActionForm action={hideCake} hidden={{ slug }} className="row">
              <button type="submit" className="btn primary">
                Hide cake
              </button>
              <Link className="btn" to="/menu/$slug" params={{ slug }} activeOptions={{ exact: true }}>
                Cancel
              </Link>
            </ActionForm>
          ) : (
            <p>
              <Link className="btn" to="/menu/$slug" params={{ slug }} activeOptions={{ exact: true }}>
                Back to {name}
              </Link>
            </p>
          )}
        </>
      )}
    </Page>
  );
}
