import { useHotkeys } from "@mantine/hooks";
import { usePageEditMode } from "@/ee/page-verification/hooks/use-page-edit-mode";
import { PageEditMode } from "@/features/user/types/user.types.ts";
import { MAIN_CONTENT_ID } from "@/components/ui/skip-to-main.tsx";

// =============================================================================
//  Edit-mode hotkeys
//
//    E                  Viewing -> Editing
//    Ctrl+Shift+Enter   Editing -> Viewing    (Cmd+Shift+Enter on macOS)
//
//  Docmost saves edits as you type, so there is nothing to submit:
//  Ctrl+Shift+Enter ends the editing session. Plain Ctrl+Enter is left alone;
//  the editor and the comment box already use it.
//  Both keys go through changeEditMode, so a verified page still asks for
//  confirmation before it opens for editing.
// =============================================================================

export function useEditModeHotkeys(pageId: string, editable: boolean) {
  const { editMode, changeEditMode } = usePageEditMode(pageId);
  const canStart = editable && editMode === PageEditMode.Read;
  const canFinish = editable && editMode === PageEditMode.Edit;

  // E is pressed while reading, so Mantine's default of skipping text fields
  // and live editors is exactly right.
  useHotkeys([
    [
      "e",
      (event) => {
        if (!canStart || !isPageKeyPress(event)) return;
        event.preventDefault();
        changeEditMode(PageEditMode.Edit);
      },
      { preventDefault: false },
    ],
  ]);

  // Ctrl+Shift+Enter is pressed while typing, so it must also fire inside the
  // page and title editors. Inputs and text areas are still skipped.
  useHotkeys(
    [
      [
        "mod+shift+Enter",
        (event) => {
          if (!canFinish || !isPageKeyPress(event)) return;
          event.preventDefault();
          changeEditMode(PageEditMode.Read);
          blurFocusedElement();
        },
        { preventDefault: false },
      ],
    ],
    ["INPUT", "TEXTAREA", "SELECT"],
    true,
  );
}

// =============================================================================
//  Helpers
// =============================================================================

// A fresh key press on the page itself, not already used by a menu or the
// editor. "On the page" means nothing focused, or focus inside the main
// content area; the sidebar, comments panel, menus and dialogs sit outside it.
function isPageKeyPress(event: KeyboardEvent): boolean {
  if (event.repeat || event.isComposing || event.defaultPrevented) return false;

  const target = event.target;
  if (!(target instanceof Element)) return false;

  return (
    target === document.body || target.closest(`#${MAIN_CONTENT_ID}`) !== null
  );
}

// Drops the caret out of the editor once it is read-only again.
function blurFocusedElement() {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) focused.blur();
}
