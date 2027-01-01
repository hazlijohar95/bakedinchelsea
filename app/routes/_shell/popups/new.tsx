import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm } from "../../../components/forms";
import { Page, title } from "../../../components/Page";
import { PopupEditor, useEditorGuard } from "../../../components/popup-editor";
import { createPopup, duplicatePopup, getNewPopup } from "../../../server/popups";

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
        <Link to="/popups" activeOptions={{ exact: true }}>
          Pop-ups
        </Link>
      </p>
      <header className="page-head">
        <h1>New pop-up</h1>
      </header>
      {v.last ? (
        <ActionForm action={duplicatePopup} hidden={{ id: v.last.id }} className="notice popup-again">
          <span>
            Create from your last pop-up: <strong>{v.last.title}</strong>
          </span>
          <button type="submit" className="btn small">
            Duplicate
          </button>
        </ActionForm>
      ) : null}
      <PopupEditor
        action={createPopup}
        draft={v.draft}
        covers={v.covers}
        flavourNames={v.flavourNames}
        onMenu={v.onMenu}
        menu={v.menu}
        saved={null}
        now={v.now}
        guard={guard}
      />
    </Page>
  );
}
