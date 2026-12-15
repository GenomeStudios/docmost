import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { StarterKit } from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { CellSelection } from "@tiptap/pm/tables";
import { MoveBlockShortcuts } from "./move-block-shortcuts";

let editor: Editor;
afterEach(() => editor.destroy());

function setup(content: string) {
  editor = new Editor({
    extensions: [StarterKit.configure({ trailingNode: false }), TaskList, TaskItem, TableKit, MoveBlockShortcuts],
    content,
  });
  return editor;
}

// A keydown as the browser delivers it.
function press(key: "ArrowUp" | "ArrowDown") {
  const event = new KeyboardEvent("keydown", { key, altKey: true });
  return Boolean(editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event)));
}

// Position `offset` characters into the textblock reading `text`.
function at(text: string, offset = 0) {
  let pos = -1;
  editor.state.doc.descendants((node, nodePos) => {
    if (pos < 0 && node.isTextblock && node.textContent === text) pos = nodePos + 1;
  });
  return pos + offset;
}

const caret = (text: string, offset = 0) => editor.commands.setTextSelection(at(text, offset));
const select = (from: number, to: number) => editor.commands.setTextSelection({ from, to });
const text = () => editor.state.doc.textContent;
const selectedText = () => editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, "|");
const caretAt = () => {
  const { $from } = editor.state.selection;
  return [$from.parent.textContent, $from.parentOffset];
};

const list = (...items: string[]) => "<ul>" + items.map((item) => `<li><p>${item}</p></li>`).join("") + "</ul>";

describe("move block shortcuts", () => {
  it("moves the block at the caret and keeps the caret in place", () => {
    setup("<p>Alpha</p><p>Bravo</p><p>Charlie</p>");
    caret("Bravo", 2);
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("BravoAlphaCharlie");
    expect(caretAt()).toEqual(["Bravo", 2]);
    press("ArrowDown");
    press("ArrowDown");
    expect(text()).toBe("AlphaCharlieBravo");
    expect(caretAt()).toEqual(["Bravo", 2]);
  });

  it("leaves the key alone at either end", () => {
    setup("<p>Alpha</p><p>Bravo</p>");
    caret("Alpha");
    expect(press("ArrowUp")).toBe(false);
    caret("Bravo");
    expect(press("ArrowDown")).toBe(false);
    expect(text()).toBe("AlphaBravo");
  });

  it("moves a list item within its list, taking its nested list along", () => {
    setup('<p>Intro</p><ul><li><p>One</p></li><li><p>Two</p><ul><li><p>Two-a</p></li></ul></li></ul>');
    caret("Two", 1);
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("IntroTwoTwo-aOne");
    expect(editor.state.doc.child(1).firstChild!.textContent).toBe("TwoTwo-a");
    expect(caretAt()).toEqual(["Two", 1]);
    expect(press("ArrowUp")).toBe(false); // first in its list: it does not leave it
    editor.state.doc.check();
  });

  it("moves a nested item among its own siblings only", () => {
    setup('<ul><li><p>One</p><ul><li><p>One-a</p></li><li><p>One-b</p></li></ul></li><li><p>Two</p></li></ul>');
    caret("One-b");
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("OneOne-bOne-aTwo");
    expect(press("ArrowUp")).toBe(false);
    editor.state.doc.check();
  });

  it("moves task items with their checked state", () => {
    setup(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Buy</p></li>' +
        '<li data-type="taskItem" data-checked="true"><p>Cook</p></li></ul>',
    );
    caret("Cook");
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("CookBuy");
    expect(editor.state.doc.firstChild!.firstChild!.attrs.checked).toBe(true);
  });

  it("moves a selected image or divider and keeps it selected", () => {
    setup("<p>Alpha</p><hr><p>Bravo</p>");
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 7)));
    expect(press("ArrowUp")).toBe(true);
    expect(editor.state.doc.firstChild!.type.name).toBe("horizontalRule");
    const { selection } = editor.state;
    expect(selection instanceof NodeSelection && selection.node.type.name).toBe("horizontalRule");
  });

  it("moves several selected blocks together and keeps the selection", () => {
    setup("<p>Alpha</p><p>Bravo</p><p>Charlie</p><p>Delta</p>");
    select(at("Bravo", 1), at("Charlie", 2));
    const selected = selectedText();
    expect(press("ArrowDown")).toBe(true);
    expect(text()).toBe("AlphaDeltaBravoCharlie");
    expect(selectedText()).toBe(selected);
    expect(press("ArrowDown")).toBe(false);
  });

  it("moves selected list items together within their list", () => {
    setup(list("One", "Two", "Three", "Four"));
    select(at("Two", 1), at("Three", 1));
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("TwoThreeOneFour");
    expect(press("ArrowUp")).toBe(false); // first in their list: they do not leave it
    editor.state.doc.check();
  });

  it("moves a list as one block when every item is selected", () => {
    setup("<p>Intro</p>" + list("One", "Two", "Three") + "<p>Outro</p>");
    select(at("One"), at("Three", 5));
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("OneTwoThreeIntroOutro");
    expect(editor.state.doc.firstChild!.type.name).toBe("bulletList");
    editor.state.doc.check();
  });

  it("takes a partly selected list whole when the selection starts outside it", () => {
    setup("<p>Intro</p>" + list("One", "Two", "Three") + "<p>Outro</p>");
    select(at("Intro", 2), at("Two", 1));
    expect(press("ArrowDown")).toBe(true);
    expect(text()).toBe("OutroIntroOneTwoThree");
    editor.state.doc.check();
  });

  it("moves ordered list items within their list", () => {
    setup("<ol><li><p>One</p></li><li><p>Two</p></li><li><p>Three</p></li></ol>");
    caret("Three");
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("OneThreeTwo");
    expect(editor.state.doc.childCount).toBe(1);
  });

  it("moves two selected lists together, each as a whole block", () => {
    setup("<p>Intro</p>" + list("One", "Two") + "<ol><li><p>Three</p></li><li><p>Four</p></li></ol>");
    select(at("Two"), at("Three", 2));
    expect(press("ArrowUp")).toBe(true);
    expect(text()).toBe("OneTwoThreeFourIntro");
    expect(editor.state.doc.lastChild!.textContent).toBe("Intro");
    editor.state.doc.check();
  });

  it("moves the owning item when its whole nested list is selected", () => {
    setup('<ul><li><p>One</p><ul><li><p>One-a</p></li><li><p>One-b</p></li></ul></li><li><p>Two</p></li></ul>');
    select(at("One-a"), at("One-b", 3));
    expect(press("ArrowDown")).toBe(true);
    expect(text()).toBe("TwoOneOne-aOne-b");
    editor.state.doc.check();
  });

  it("moves a table with its selected cells and keeps them selected", () => {
    setup("<p>Alpha</p><table><tr><td><p>A1</p></td><td><p>B1</p></td></tr></table>");
    const cell = (text: string) => editor.state.doc.resolve(at(text)).before(-1);
    editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cell("A1"), cell("B1"))));
    const selectedCells = () => {
      const cells: string[] = [];
      const { selection } = editor.state;
      if (selection instanceof CellSelection) selection.forEachCell((node) => cells.push(node.textContent));
      return cells;
    };
    expect(selectedCells()).toEqual(["A1", "B1"]);
    expect(press("ArrowUp")).toBe(true);
    expect(editor.state.doc.firstChild!.type.name).toBe("table");
    expect(selectedCells()).toEqual(["A1", "B1"]);
  });

  it("undoes a move in one step", () => {
    setup("<p>Alpha</p><p>Bravo</p>");
    caret("Bravo");
    press("ArrowUp");
    editor.commands.undo();
    expect(text()).toBe("AlphaBravo");
  });

  it("does nothing while the editor is read-only", () => {
    setup("<p>Alpha</p><p>Bravo</p>");
    caret("Bravo");
    editor.setEditable(false);
    expect(press("ArrowUp")).toBe(false);
    expect(text()).toBe("AlphaBravo");
  });
});
