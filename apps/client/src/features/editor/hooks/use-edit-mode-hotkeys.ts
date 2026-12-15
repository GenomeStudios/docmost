import { useEffect } from "react";
import { usePageEditMode } from "@/ee/page-verification/hooks/use-page-edit-mode";
import { PageEditMode } from "@/features/user/types/user.types.ts";
import { platformModifierKey } from "@/lib/utils.tsx";
import { MAIN_CONTENT_ID } from "@/components/ui/skip-to-main.tsx";

// =============================================================================
//  Edit-mode hotkeys
//
//    E             Viewing -> Editing
//    Ctrl+Enter    Editing -> Viewing    (Cmd+Enter on macOS; Shift optional)
//
//  Docmost saves edits as you type, so there is nothing to submit: Ctrl+Enter
//  ends the editing session. Both keys go through changeEditMode, so a
//  verified page still asks for confirmation before it opens for editing.
//
//  One window listener in the capture phase sees every key press first,
//  before the editor or anything else on the page can use or stop it. That
//  is also what takes Ctrl+Enter from the editor, which would otherwise turn
//  it into a line break (Shift+Enter still does that).
// =============================================================================

export function useEditModeHotkeys(pageId: string, editable: boolean) {
  const { editMode, changeEditMode } = usePageEditMode(pageId);

  useEffect(() => {
    if (!editable) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const nextMode = getHotkeyMode(event, editMode);
      if (!nextMode) return;

      event.preventDefault();
      event.stopPropagation();
      changeEditMode(nextMode);
      if (nextMode === PageEditMode.Read) blurFocusedElement();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [editable, editMode, changeEditMode]);
}

// =============================================================================
//  Key rules
// =============================================================================

// The mode a key press switches to, or null when it is not a hotkey here.
function getHotkeyMode(
  event: KeyboardEvent,
  editMode: PageEditMode,
): PageEditMode | null {
  if (event.repeat || event.isComposing) return null;

  const target = event.target;
  if (!(target instanceof Element)) return null;
  if (!isOnPage(target) || isFormField(target)) return null;

  if (
    editMode === PageEditMode.Read &&
    isPlainE(event) &&
    !isInLiveEditor(target)
  ) {
    return PageEditMode.Edit;
  }

  if (editMode === PageEditMode.Edit && isFinishKey(event)) {
    return PageEditMode.Read;
  }

  return null;
}

function isPlainE(event: KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === "e" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

function isFinishKey(event: KeyboardEvent): boolean {
  return event.key === "Enter" && platformModifierKey(event) && !event.altKey;
}

// =============================================================================
//  Where a key press counts
// =============================================================================

// The page itself: nothing focused, or focus inside the main content area.
// The sidebar (with its type-ahead), the comments panel, menus and dialogs
// all sit outside it.
function isOnPage(el: Element): boolean {
  return el === document.body || el.closest(`#${MAIN_CONTENT_ID}`) !== null;
}

function isFormField(el: Element): boolean {
  return ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

// Inside an editor that accepts typing. Read-only editors are marked
// contenteditable="false", so they do not count.
function isInLiveEditor(el: Element): boolean {
  return (
    el.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

// Drops the caret out of the editor once it is read-only again.
function blurFocusedElement() {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) focused.blur();
}
