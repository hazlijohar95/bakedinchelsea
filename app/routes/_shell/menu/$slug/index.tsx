import { createFileRoute, notFound } from "@tanstack/react-router";
import { ProductForm } from "../../../../components/menu";
import { title } from "../../../../components/Page";
import { getCake, saveCake } from "../../../../server/menu";

export const Route = createFileRoute("/_shell/menu/$slug/")({
  staticData: { section: "menu" },
  loader: async ({ params }) => {
    const cake = await getCake({ data: { slug: params.slug } });
    if (!cake) throw notFound();
    return cake;
  },
  head: ({ loaderData }) => title(loaderData?.name ?? "Menu"),
  component: EditCake,
});

function EditCake() {
  const v = Route.useLoaderData();
  // Drawn afresh from what was saved, so the photos show in their saved order.
  return (
    <ProductForm
      key={JSON.stringify(v.draft)}
      draft={v.draft}
      title={v.name}
      action={saveCake}
      slug={v.slug}
      removable={v.removable}
    />
  );
}
