import { createFileRoute, Link } from "@tanstack/react-router";
import { Page, title } from "../../../components/Page";
import { PopupEditor, useEditorGuard } from "../../../components/popups";
import { createPopup, getNewPopup } from "../../../server/popups";

export const Route = createFileRoute("/_shell/popups/new")({
  staticData: { section: "popups" },
  loader: () => getNewPopup(),
  head: () => title("New pop-up"),
  component: NewPopup,
});

function NewPopup() {
  const v = Route.useLoaderData();
  const guard = useEditorGuard(v);
  return (
    <Page>
      <p className="crumb">
        <Link to="/popups">Pop-ups</Link>
      </p>
      <header className="page-head">
        <h1>New pop-up</h1>
      </header>
      <PopupEditor
        action={createPopup}
        draft={v.draft}
        covers={v.covers}
        flavourNames={v.flavourNames}
        saved={null}
        now={v.now}
        guard={guard}
      />
    </Page>
  );
}
