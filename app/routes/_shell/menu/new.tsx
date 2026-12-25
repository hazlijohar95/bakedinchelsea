import { createFileRoute } from "@tanstack/react-router";
import { ProductForm } from "../../../components/menu";
import { title } from "../../../components/Page";
import { addCake, getNewCake } from "../../../server/menu";

export const Route = createFileRoute("/_shell/menu/new")({
  staticData: { section: "menu" },
  // Duplicate opens this page with ?from=<slug>.
  validateSearch: (search: Record<string, unknown>): { from?: string } =>
    typeof search.from === "string" && search.from ? { from: search.from } : {},
  loaderDeps: ({ search }) => ({ from: search.from }),
  loader: ({ deps }) => getNewCake({ data: { from: deps.from } }),
  head: () => title("Add a cake"),
  component: NewCake,
});

function NewCake() {
  const v = Route.useLoaderData();
  return (
    <ProductForm
      key={v.copiedFrom ?? ""}
      draft={v.draft}
      title="Add a cake"
      action={addCake}
      settings={v.settings}
      copiedFrom={v.copiedFrom}
    />
  );
}
