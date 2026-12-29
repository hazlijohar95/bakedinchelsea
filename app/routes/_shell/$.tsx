import { createFileRoute, notFound } from "@tanstack/react-router";
import { title } from "../../components/Page";

// Any address no other screen has: "Page not found", inside the frame, so the nav is there to leave by.

export const Route = createFileRoute("/_shell/$")({
  loader: () => {
    throw notFound();
  },
  head: () => title("Page not found"),
});
