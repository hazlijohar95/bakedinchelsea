import { createFileRoute } from "@tanstack/react-router";
import { Door } from "../../../../components/door";
import { title } from "../../../../components/Page";
import { getDoor } from "../../../../server/door";

// Door mode is drawn inside the shell, as it always was; admin.css hides the nav while a .door is on the page, so a
// stray tap at the table can't leave it.
export const Route = createFileRoute("/_shell/popups/$id/door")({
  staticData: { section: "popups" },
  loader: ({ params }) => getDoor({ data: { id: params.id } }),
  head: ({ loaderData }) => title(loaderData ? `Check-in · ${loaderData.title}` : "Check-in"),
  component: DoorRoute,
});

function DoorRoute() {
  const door = Route.useLoaderData();
  return <Door id={door.id} title={door.title} />;
}
