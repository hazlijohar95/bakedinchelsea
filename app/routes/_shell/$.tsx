import { createFileRoute, notFound } from "@tanstack/react-router";

// Any address no other screen has: "Page not found", inside the frame, so the nav is there to leave by.

export const Route = createFileRoute("/_shell/$")({
  loader: () => {
    throw notFound();
  },
});
