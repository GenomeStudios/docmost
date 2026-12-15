import { cleanup, renderHook } from "@testing-library/react";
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
const finishKeys = { ctrlKey: true, shiftKey: true };

function openPage(editMode: PageEditMode, editable = true) {
  pageMode.editMode = editMode;
  document.body.innerHTML = `
    <nav><button id="tree-node">Page</button></nav>
    <main id="${MAIN_CONTENT_ID}">
      <button id="mode-menu">Viewing</button>
      <input id="search" />
      <div contenteditable="true" id="live-editor"></div>
    </main>
    <aside><button id="comment-button">Comment</button></aside>
  `;
  // jsdom does not compute isContentEditable; a browser would.
  Object.defineProperty(
    document.getElementById("live-editor"),
    "isContentEditable",
    {
      value: true,
    },
  );
  renderHook(() => useEditModeHotkeys("page-1", editable));
}

function press(
  targetId: string | null,
  key: string,
  init: KeyboardEventInit = {},
) {
  const target = targetId ? document.getElementById(targetId) : document.body;
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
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
    expect(pageMode.changeEditMode).toHaveBeenNthCalledWith(1, Edit);
    expect(pageMode.changeEditMode).toHaveBeenNthCalledWith(2, Edit);
  });

  it("ignores E outside the page, in text fields and in editors", () => {
    openPage(Read);
    press("tree-node", "e");
    press("comment-button", "e");
    press("search", "e");
    press("live-editor", "e");
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("ignores E with a modifier or held down", () => {
    openPage(Read);
    press(null, "E", { shiftKey: true });
    press(null, "e", { ctrlKey: true });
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
//  Ctrl+Shift+Enter: Editing -> Viewing
// =============================================================================

describe("Ctrl+Shift+Enter", () => {
  it("switches Editing to Viewing, also from inside the editor", () => {
    openPage(Edit);
    press("live-editor", "Enter", finishKeys);
    press(null, "Enter", finishKeys);
    expect(pageMode.changeEditMode).toHaveBeenNthCalledWith(1, Read);
    expect(pageMode.changeEditMode).toHaveBeenNthCalledWith(2, Read);
  });

  it("leaves plain Ctrl+Enter to the editor", () => {
    openPage(Edit);
    press("live-editor", "Enter", { ctrlKey: true });
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("ignores it outside the page and in text fields", () => {
    openPage(Edit);
    press("comment-button", "Enter", finishKeys);
    press("search", "Enter", finishKeys);
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("skips a key press that a menu in the editor already used", () => {
    openPage(Edit);
    document
      .getElementById("live-editor")
      .addEventListener("keydown", (event) => event.preventDefault());
    press("live-editor", "Enter", finishKeys);
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });

  it("does nothing while Viewing", () => {
    openPage(Read);
    press(null, "Enter", finishKeys);
    expect(pageMode.changeEditMode).not.toHaveBeenCalled();
  });
});
