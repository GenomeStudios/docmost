import { cleanup, renderHook } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageEditMode } from "@/features/user/types/user.types.ts";
import { MAIN_CONTENT_ID } from "@/components/ui/skip-to-main.tsx";
import { useEditModeHotkeys } from "./use-edit-mode-hotkeys";

// =============================================================================
//  Fixtures
//
//  usePageEditMode is stubbed: the real one pulls in the whole app. The page
//  is a small DOM with a sidebar, the main content area and a comments panel.
// =============================================================================

const pageMode = vi.hoisted(() => ({
  editMode: "read",
  changeEditMode: vi.fn(),
}));

vi.mock("@/ee/page-verification/hooks/use-page-edit-mode", () => ({
  usePageEditMode: () => pageMode,
}));

const { Edit, Read } = PageEditMode;
const ctrl = { ctrlKey: true };

function openPage(editMode: PageEditMode, editable = true) {
  pageMode.editMode = editMode;
  document.body.innerHTML = `
    <nav><a id="tree-node" href="#">Page</a></nav>
    <main id="${MAIN_CONTENT_ID}">
      <button id="mode-menu">Viewing</button>
      <input id="search" />
      <div contenteditable="false" id="read-only-editor"><p id="read-only-text">x</p></div>
      <div contenteditable="true" id="live-editor"><p id="live-text">x</p></div>
    </main>
    <aside><div contenteditable="true" id="comment-editor"></div></aside>
  `;
  renderHook(() => useEditModeHotkeys("page-1", editable));
}

// Dispatches a keydown on an element and reports whether it got past the
// hotkeys, i.e. whether the element's own handlers would still see it.
function press(
  targetId: string | null,
  key: string,
  init: KeyboardEventInit = {},
): boolean {
  const target = targetId ? document.getElementById(targetId) : document.body;
  let reachedTarget = false;
  const listener = () => (reachedTarget = true);
  target.addEventListener("keydown", listener);
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
  target.removeEventListener("keydown", listener);
  return reachedTarget;
}

beforeEach(() => pageMode.changeEditMode.mockClear());

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

// =============================================================================
//  E: Viewing -> Editing
// =============================================================================

describe("E", () => {
  it("switches Viewing to Editing from the page", () => {
    openPage(Read);
    press(null, "e");
    press("mode-menu", "e");
    press("read-only-text", "E"); // caps lock
    expect(pageMode.changeEditMode).toHaveBeenCalledTimes(3);
    expect(pageMode.changeEditMode).toHaveBeenCalledWith(Edit);
  });

  it("leaves E to the sidebar, comments, text fields and editors", () => {
    openPage(Read);
    expect(press("tree-node", "e")).toBe(true); // the tree's type-ahead
    press("comment-editor", "e");
    press("search", "e");
    press("live-text", "e");
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("ignores E with a modifier or held down", () => {
    openPage(Read);
    press(null, "E", { shiftKey: true });
    press(null, "e", ctrl);
    press(null, "e", { repeat: true });
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("does nothing while Editing, or where the page cannot be edited", () => {
    openPage(Edit);
    press(null, "e");
    cleanup();
    openPage(Read, false);
    press(null, "e");
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });
});

// =============================================================================
//  Ctrl+Enter: Editing -> Viewing
// =============================================================================

describe("Ctrl+Enter", () => {
  it("switches Editing to Viewing before the editor sees the key", () => {
    openPage(Edit);
    expect(press("live-text", "Enter", ctrl)).toBe(false);
    expect(pageMode.changeEditMode).toHaveBeenCalledWith(Read);
  });

  it("also works with Shift, and from the page outside the editor", () => {
    openPage(Edit);
    press("live-text", "Enter", { ctrlKey: true, shiftKey: true });
    press(null, "Enter", ctrl);
    expect(pageMode.changeEditMode).toHaveBeenCalledTimes(2);
  });

  it("leaves the comment editor and text fields their own Ctrl+Enter", () => {
    openPage(Edit);
    expect(press("comment-editor", "Enter", ctrl)).toBe(true);
    expect(press("search", "Enter", ctrl)).toBe(true);
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("leaves plain Enter and Alt+Ctrl+Enter alone", () => {
    openPage(Edit);
    expect(press("live-text", "Enter")).toBe(true);
    expect(press("live-text", "Enter", { ctrlKey: true, altKey: true })).toBe(
      true,
    );
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("does nothing while Viewing", () => {
    openPage(Read);
    expect(press(null, "Enter", ctrl)).toBe(true);
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });
});

// =============================================================================
//  In a real editor: Ctrl+Enter submits, Shift+Enter is the soft line break
// =============================================================================

describe("in a real editor", () => {
  let editor: Editor;

  function openEditor() {
    openPage(Edit);
    editor = new Editor({
      element: document.getElementById("live-editor"),
      extensions: [StarterKit],
      content: "<p>Hello</p>",
    });
    editor.commands.setTextSelection(3);
  }

  function typeInEditor(init: KeyboardEventInit) {
    editor.view.dom.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  }

  const hasSoftLineBreak = () => editor.getHTML().includes("<br>");

  afterEach(() => editor?.destroy());

  it("Ctrl+Enter submits, and adds no line break", () => {
    openEditor();
    typeInEditor(ctrl);
    expect(pageMode.changeEditMode).toHaveBeenCalledWith(Read);
    expect(hasSoftLineBreak()).toBe(false);
  });

  it("Shift+Enter adds the soft line break, and does not submit", () => {
    openEditor();
    typeInEditor({ shiftKey: true });
    expect(hasSoftLineBreak()).toBe(true);
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });
});
