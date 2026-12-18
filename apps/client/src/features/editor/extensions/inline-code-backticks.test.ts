import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Collaboration } from "@tiptap/extension-collaboration";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { InlineCodeBackticks } from "./inline-code-backticks";

// =============================================================================
//  Fixtures
// =============================================================================

let editor: Editor;
afterEach(() => editor.destroy());

function setup(content: string, editable = true) {
  editor = new Editor({
    extensions: [StarterKit.configure({ trailingNode: false }), InlineCodeBackticks],
    content,
    editable,
  });
  return editor;
}

const backticks = () => Array.from(editor.view.dom.querySelectorAll(".inline-code-backtick"));
const edges = () =>
  backticks().map((tick) => (tick.classList.contains("inline-code-backtick-open") ? "open" : "close"));

// =============================================================================
//  Stage I.1: visible backticks while editing
// =============================================================================

describe("inline code backticks", () => {
  it("draws a backtick at each end of inline code, inside the code box", () => {
    setup("<p>Run <code>npm test</code> now</p>");
    expect(edges()).toEqual(["open", "close"]);
    expect(editor.view.dom.querySelector("code")!.textContent).toBe("`npm test`");
  });

  it("draws a pair for every separate run", () => {
    setup("<p><code>a</code> and <code>b</code></p><p>x<code>c</code><br><code>d</code></p>");
    expect(edges()).toEqual(["open", "close", "open", "close", "open", "close", "open", "close"]);
  });

  it("leaves code blocks alone", () => {
    setup("<pre><code>const a = 1;</code></pre>");
    expect(backticks()).toHaveLength(0);
  });

  it("shows nothing while viewing, and follows mode switches", () => {
    setup("<p><code>x</code></p>", false);
    expect(backticks()).toHaveLength(0);
    editor.setEditable(true);
    expect(backticks()).toHaveLength(2);
    editor.setEditable(false);
    expect(backticks()).toHaveLength(0);
  });

  it("never changes the document or its HTML", () => {
    const content = "<p>Run <code>npm test</code> now</p>";
    setup(content);
    const plain = new Editor({ extensions: [StarterKit.configure({ trailingNode: false })], content });
    expect(editor.getJSON()).toEqual(plain.getJSON());
    expect(editor.getHTML()).toBe(plain.getHTML());
    expect(editor.state.doc.textContent).toBe("Run npm test now");
    plain.destroy();
  });

  it("follows edits to the document", () => {
    setup("<p>plain</p>");
    expect(backticks()).toHaveLength(0);
    editor.commands.setTextSelection({ from: 1, to: 6 });
    editor.commands.toggleCode();
    expect(edges()).toEqual(["open", "close"]);
  });
});

// =============================================================================
//  Stage I.2 / I.4 fixtures
//
//  "<p>a <code>bc</code> d</p>": "a " is 1-3, the code run "bc" is 3-5 (opening
//  edge 3, closing edge 5), " d" is 5-7.
// =============================================================================

const sample = "<p>a <code>bc</code> d</p>";

const caretAt = (pos: number) => editor.commands.setTextSelection(pos);
const type = (text: string) => editor.view.dispatch(editor.state.tr.insertText(text));
const caret = () => editor.state.selection.from;

// A keydown as the browser delivers it, through the editor's key handling.
function press(key: string) {
  const event = new KeyboardEvent("keydown", { key });
  return Boolean(editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event)));
}

function click(pos: number, target: Element) {
  const event = new MouseEvent("click", { detail: 1 });
  Object.defineProperty(event, "target", { value: target });
  return Boolean(editor.view.someProp("handleClick", (handle) => handle(editor.view, pos, event)));
}

// Which of the four stops the drawn caret sits at, read from the page itself:
// |(`  (`|  |`)  `)|  or null when no caret is drawn.
function drawnStop() {
  const drawn = editor.view.dom.querySelector(".inline-code-caret");
  if (!drawn) return null;
  const inBox = Boolean(drawn.parentElement?.closest("code"));
  // The caret's immediate neighbours, text included.
  const prev = drawn.previousSibling instanceof Element ? drawn.previousSibling : null;
  const next = drawn.nextSibling instanceof Element ? drawn.nextSibling : null;
  if (!inBox && next?.tagName === "CODE") return "|(`";
  if (inBox && prev?.classList.contains("inline-code-backtick-open")) return "(`|";
  if (inBox && next?.classList.contains("inline-code-backtick-close")) return "|`)";
  if (!inBox && prev?.tagName === "CODE") return "`)|";
  return "elsewhere";
}

const atEdgeClass = () => editor.view.dom.classList.contains("inline-code-at-edge");

// =============================================================================
//  Stage I.2: one caret stop on each side of every backtick
// =============================================================================

describe("arrow keys at backticks", () => {
  it("moving right stops before the closing backtick, then after it", () => {
    setup(sample);
    caretAt(4);
    expect(press("ArrowRight")).toBe(true);
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>bcx</code> d</p>");
    expect(press("ArrowRight")).toBe(true);
    expect(caret()).toBe(6);
    type("y");
    expect(editor.getHTML()).toBe("<p>a <code>bcx</code>y d</p>");
  });

  it("moving left onto the closing backtick lands after it, then crosses inside", () => {
    setup(sample);
    caretAt(6);
    press("ArrowLeft");
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>bc</code>x d</p>");

    setup(sample);
    caretAt(6);
    press("ArrowLeft");
    press("ArrowLeft");
    expect(caret()).toBe(5);
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>bcx</code> d</p>");
  });

  it("moving right onto the opening backtick lands before it, then crosses inside", () => {
    setup(sample);
    caretAt(2);
    press("ArrowRight");
    type("x");
    expect(editor.getHTML()).toBe("<p>a x<code>bc</code> d</p>");

    setup(sample);
    caretAt(2);
    press("ArrowRight");
    press("ArrowRight");
    expect(caret()).toBe(3);
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>xbc</code> d</p>");
  });

  it("moving left out of the code stops after the opening backtick, then before it", () => {
    setup(sample);
    caretAt(4);
    press("ArrowLeft");
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>xbc</code> d</p>");

    setup(sample);
    caretAt(4);
    press("ArrowLeft");
    press("ArrowLeft");
    expect(caret()).toBe(3);
    type("y");
    expect(editor.getHTML()).toBe("<p>a y<code>bc</code> d</p>");
  });

  it("draws the caret at each of the four stops, one press apart", () => {
    setup(sample);
    caretAt(2);
    expect(drawnStop()).toBe(null); // not at a backtick: the browser's caret
    press("ArrowRight");
    expect(drawnStop()).toBe("|(`");
    press("ArrowRight");
    expect(drawnStop()).toBe("(`|");
    caretAt(4); // between b and c the browser moves the caret itself
    expect(drawnStop()).toBe(null);
    press("ArrowRight");
    expect(drawnStop()).toBe("|`)");
    press("ArrowRight");
    expect(drawnStop()).toBe("`)|");
    press("ArrowLeft");
    expect(drawnStop()).toBe("|`)");
  });

  it("hides the browser's caret only at a backtick", () => {
    setup(sample);
    caretAt(4);
    expect(atEdgeClass()).toBe(false);
    press("ArrowRight");
    expect(atEdgeClass()).toBe(true);
  });

  it("does nothing while viewing", () => {
    setup(sample);
    caretAt(4);
    editor.setEditable(false);
    expect(press("ArrowRight")).toBe(false);
    caretAt(5);
    expect(drawnStop()).toBe(null);
    expect(atEdgeClass()).toBe(false);
  });
});

// =============================================================================
//  Stage I.4: deleting a backtick unwraps the code
// =============================================================================

describe("deleting a backtick", () => {
  it("Backspace after the closing backtick unwraps and keeps the opening one", () => {
    setup(sample);
    caretAt(4);
    press("ArrowRight");
    press("ArrowRight"); // `)|
    expect(press("Backspace")).toBe(true);
    expect(editor.getHTML()).toBe("<p>a `bc d</p>");
    expect(caret()).toBe(6); // right after "bc"
  });

  it("Delete before the opening backtick unwraps and keeps the closing one", () => {
    setup(sample);
    caretAt(2);
    press("ArrowRight"); // |(`
    expect(press("Delete")).toBe(true);
    expect(editor.getHTML()).toBe("<p>a bc` d</p>");
    expect(caret()).toBe(3);
  });

  it("Backspace just inside the opening backtick and Delete just inside the closing one unwrap too", () => {
    setup(sample);
    caretAt(4);
    press("ArrowLeft"); // (`|
    expect(press("Backspace")).toBe(true);
    expect(editor.getHTML()).toBe("<p>a bc` d</p>");
    expect(caret()).toBe(3);

    setup(sample);
    caretAt(4);
    press("ArrowRight"); // |`)
    expect(press("Delete")).toBe(true);
    expect(editor.getHTML()).toBe("<p>a `bc d</p>");
    expect(caret()).toBe(6);
  });

  it("undoes an unwrap in one step", () => {
    setup(sample);
    caretAt(4);
    press("ArrowRight");
    press("ArrowRight");
    press("Backspace");
    editor.commands.undo();
    expect(editor.getHTML()).toBe(sample);
  });
});

describe("deleting next to a backtick keeps the caret's side", () => {
  it("Backspace inside before the closing backtick deletes the last character and stays inside", () => {
    setup(sample);
    caretAt(4);
    press("ArrowRight"); // |`)
    press("Backspace");
    expect(editor.getHTML()).toBe("<p>a <code>b</code> d</p>");
    expect(drawnStop()).toBe("|`)");
    type("z");
    expect(editor.getHTML()).toBe("<p>a <code>bz</code> d</p>");
  });

  it("Backspace onto the closing backtick from the right lands outside", () => {
    setup(sample);
    caretAt(6); // after the space following the code
    press("Backspace");
    expect(editor.getHTML()).toBe("<p>a <code>bc</code>d</p>");
    expect(drawnStop()).toBe("`)|");
    type("z");
    expect(editor.getHTML()).toBe("<p>a <code>bc</code>zd</p>");
  });

  it("Backspace onto the opening backtick from inside lands inside", () => {
    setup(sample);
    caretAt(4); // after "b"
    press("Backspace");
    expect(editor.getHTML()).toBe("<p>a <code>c</code> d</p>");
    expect(drawnStop()).toBe("(`|");
    type("z");
    expect(editor.getHTML()).toBe("<p>a <code>zc</code> d</p>");
  });

  it("Delete after the closing backtick keeps the caret outside", () => {
    setup(sample);
    caretAt(4);
    press("ArrowRight");
    press("ArrowRight"); // `)|
    press("Delete");
    expect(editor.getHTML()).toBe("<p>a <code>bc</code>d</p>");
    expect(drawnStop()).toBe("`)|");
  });
});

// =============================================================================
//  Clicks at an edge (D.7)
// =============================================================================

describe("clicking at a backtick", () => {
  it("lands inside when the click is on the code, outside when it is not", () => {
    setup(sample);
    expect(click(5, editor.view.dom.querySelector("code")!)).toBe(true);
    expect(drawnStop()).toBe("|`)");
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>bcx</code> d</p>");

    setup(sample);
    expect(click(5, editor.view.dom.querySelector("p")!)).toBe(true);
    expect(drawnStop()).toBe("`)|");

    setup(sample);
    expect(click(3, editor.view.dom.querySelector("code")!)).toBe(true);
    expect(drawnStop()).toBe("(`|");
  });
});

// =============================================================================
//  Stage I.3: a typed backtick pairs in either order
// =============================================================================

// Types a backtick through the editor's typed-text path, like the keyboard.
function typeBacktick() {
  const { from, to } = editor.state.selection;
  const handled = editor.view.someProp("handleTextInput", (handle) =>
    handle(editor.view, from, to, "`", () => editor.state.tr.insertText("`", from, to)),
  );
  if (!handled) editor.view.dispatch(editor.state.tr.insertText("`", from, to));
}

describe("pairing a typed backtick", () => {
  it("closing typed last: the text becomes code and the caret ends outside", () => {
    setup("<p>a `bc</p>");
    caretAt(6);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p>a <code>bc</code></p>");
    expect(drawnStop()).toBe("`)|");
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>bc</code>x</p>");
  });

  it("opening typed last: the text becomes code and the caret ends inside", () => {
    setup("<p>a bc` d</p>");
    caretAt(3);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p>a <code>bc</code> d</p>");
    expect(drawnStop()).toBe("(`|");
    type("x");
    expect(editor.getHTML()).toBe("<p>a <code>xbc</code> d</p>");
  });

  it("re-forms code after its opening backtick was deleted", () => {
    setup(sample);
    caretAt(2);
    press("ArrowRight"); // |(`
    press("Delete"); // a |bc` d
    typeBacktick();
    expect(editor.getHTML()).toBe(sample);
    expect(drawnStop()).toBe("(`|");
  });

  it("pairs with a backtick before the caret first", () => {
    setup("<p>`ab`</p>");
    caretAt(3);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p><code>a</code>b`</p>");
  });

  it("types a lone backtick as a character", () => {
    setup("<p>ab</p>");
    caretAt(2);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p>a`b</p>");
  });

  it("never pairs across a line break or onto existing code", () => {
    setup("<p>`a<br>b</p>");
    caretAt(5);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p>`a<br>b`</p>");

    setup("<p><code>ab</code>`c</p>");
    caretAt(5);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p><code>ab</code>`c`</p>");
  });

  it("splits code at a backtick typed inside it; in a code block it is a character", () => {
    setup(sample);
    caretAt(4);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p>a <code>b</code>c` d</p>");
    expect(drawnStop()).toBe("`)|");

    setup("<pre><code>`a</code></pre>");
    caretAt(3);
    typeBacktick();
    expect(editor.getHTML()).toBe("<pre><code>`a`</code></pre>");
  });

  it("leaves backticks in loaded or inserted text alone", () => {
    setup("<p>`a`</p>");
    expect(editor.getHTML()).toBe("<p>`a`</p>");
    editor.view.dispatch(editor.state.tr.insertText(" `b`", 4));
    expect(editor.getHTML()).toBe("<p>`a` `b`</p>");
  });

  it("one undo returns to the text before the backtick was typed", () => {
    setup("<p>a `bc</p>");
    caretAt(6);
    typeBacktick();
    editor.commands.undo();
    expect(editor.getHTML()).toBe("<p>a `bc</p>");
  });
});

// =============================================================================
//  Undo: each unwrap and pairing is its own step
// =============================================================================

// The page editor's setup: collaborative (Yjs) undo instead of
// prosemirror-history. Its undo manager groups changes made close together.
function setupCollaborative(content: string) {
  editor = new Editor({
    extensions: [
      StarterKit.configure({ trailingNode: false, undoRedo: false }),
      Collaboration.configure({ document: new Y.Doc() }),
      InlineCodeBackticks,
    ],
  });
  editor.commands.setContent(content);
  yUndoPluginKey.getState(editor.state).undoManager.clear();
}

// (`|code`) Backspace -> |code` then ` -> (`|code`) then Ctrl+Z -> |code`
function unwrapThenRepair() {
  caretAt(4);
  press("ArrowLeft"); // (`|
  press("Backspace"); // a |bc` d
  typeBacktick(); // (`|
  expect(editor.getHTML()).toBe(sample);
}

describe("undoing an unwrap and a pairing", () => {
  it("undoes the re-pairing alone, then the unwrap", () => {
    setup(sample);
    unwrapThenRepair();
    editor.commands.undo();
    expect(editor.getHTML()).toBe("<p>a bc` d</p>");
    editor.commands.undo();
    expect(editor.getHTML()).toBe(sample);
  });

  it("does the same with the page editor's collaborative undo", () => {
    setupCollaborative(sample);
    unwrapThenRepair();
    editor.commands.undo();
    expect(editor.getHTML()).toBe("<p>a bc` d</p>");
    editor.commands.undo();
    expect(editor.getHTML()).toBe(sample);
  });
});

// =============================================================================
//  Re-pairing after a backtick is deleted
// =============================================================================

describe("re-pairing the backtick left behind", () => {
  // "text " 1-6, code "code" 6-10, " texttext " 10-20, "`" 20-21, " text" 21-26
  const later = "<p>text <code>code</code> texttext ` text</p>";

  it("a kept opening backtick pairs with the next one after it", () => {
    setup(later);
    caretAt(9);
    press("ArrowRight");
    press("ArrowRight"); // `)|
    press("Backspace");
    expect(editor.getHTML()).toBe("<p>text <code>code texttext </code> text</p>");
    expect(caret()).toBe(10); // where the deleted backtick was, now inside the code
  });

  it("a kept closing backtick pairs with the one before it", () => {
    // "a " 1-3, "`" 3-4, " b " 4-7, code "c" 7-8, " d" 8-10
    setup("<p>a ` b <code>c</code> d</p>");
    caretAt(6);
    press("ArrowRight"); // |(`
    press("Delete");
    expect(editor.getHTML()).toBe("<p>a <code> b c</code> d</p>");
    expect(caret()).toBe(6);
  });

  it("one undo brings the original code back", () => {
    setup(later);
    caretAt(9);
    press("ArrowRight");
    press("ArrowRight");
    press("Backspace");
    editor.commands.undo();
    expect(editor.getHTML()).toBe(later);
  });
});

// =============================================================================
//  The line read as markdown
// =============================================================================

describe("re-reading the line like markdown", () => {
  it("a backtick typed inside code closes it there: (`1`)23`", () => {
    setup("<p><code>123</code></p>");
    caretAt(2);
    typeBacktick();
    expect(editor.getHTML()).toBe("<p><code>1</code>23`</p>");
    expect(drawnStop()).toBe("`)|");
  });

  it("pairs every backtick of a line left to right", () => {
    const line = "f`hjv`v`oyuv`oyuv`yv`uyv`yuov`ov";
    setup(`<p>${line}</p>`);
    caretAt(1 + line.length);
    typeBacktick();
    expect(editor.getHTML()).toBe(
      "<p>f<code>hjv</code>v<code>oyuv</code>oyuv<code>yv</code>uyv<code>yuov</code>ov`</p>",
    );
  });
});

// =============================================================================
//  Cutting and copying across a backtick (D.15, D.16)
// =============================================================================

// "text " 1-6, code "code" 6-10, " texttext" 10-19
const line = "<p>text <code>code</code> texttext</p>";

// What the clipboard gets for a selection, code parts shown as <code>.
function copied(from: number, to: number) {
  editor.commands.setTextSelection({ from, to });
  let slice = editor.state.selection.content();
  editor.view.someProp("transformCopied", (transform) => {
    slice = transform(slice, editor.view);
  });
  const parts: string[] = [];
  slice.content.descendants((node) => {
    if (!node.isText) return;
    const code = node.marks.some((mark) => mark.type.name === "code");
    parts.push(code ? `<code>${node.text}</code>` : node.text!);
  });
  return parts.join("");
}

function cut(from: number, to: number) {
  editor.commands.setTextSelection({ from, to });
  editor.view.dispatch(editor.state.tr.deleteSelection().setMeta("uiEvent", "cut"));
}

describe("a selection across one backtick", () => {
  it("copies the crossed part as plain text with the backtick it holds", () => {
    setup(line);
    expect(copied(1, 8)).toBe("text `co");
    expect(copied(8, 19)).toBe("de` texttext");
  });

  it("copies a whole capsule, or part of one without its backticks, as code", () => {
    setup(line);
    expect(copied(6, 10)).toBe("<code>code</code>");
    setup("<p><code>abcd</code></p>");
    expect(copied(2, 4)).toBe("<code>bc</code>");
  });

  it("cutting it unwraps what is left, keeping the other backtick", () => {
    setup(line);
    cut(1, 8);
    expect(editor.getHTML()).toBe("<p>de` texttext</p>");

    setup(line);
    cut(8, 19);
    expect(editor.getHTML()).toBe("<p>text `co</p>");
  });

  it("the kept backtick pairs again after a cut", () => {
    setup("<p>text <code>code</code> texttext ` end</p>");
    cut(1, 8);
    expect(editor.getHTML()).toBe("<p>de<code> texttext </code> end</p>");
  });

  it("typing over it does the same", () => {
    setup(line);
    editor.commands.setTextSelection({ from: 1, to: 8 });
    editor.view.dispatch(editor.state.tr.insertText("x", 1, 8));
    expect(editor.getHTML()).toBe("<p>xde` texttext</p>");
  });

  it("leaves a cut strictly inside a capsule as code", () => {
    setup(line);
    cut(7, 9);
    expect(editor.getHTML()).toBe("<p>text <code>ce</code> texttext</p>");
  });

  it("one undo restores the cut and the capsule", () => {
    setup(line);
    cut(1, 8);
    editor.commands.undo();
    expect(editor.getHTML()).toBe(line);
  });
});

describe("a selection across one backtick and into another paragraph", () => {
  // p1: "a " 1-3, code "bc" 3-5, " d" 5-7 | p2: "ef" 9-11
  const twoBlocks = "<p>a <code>bc</code> d</p><p>ef</p>";

  it("typing over it joins the paragraphs and leaves the typed text plain", () => {
    setup(twoBlocks);
    editor.commands.setTextSelection({ from: 4, to: 10 });
    editor.view.dispatch(editor.state.tr.insertText("Z", 4, 10));
    expect(editor.getHTML()).toBe("<p>a `bZf</p>");
  });

  it("Backspace over it joins the paragraphs", () => {
    setup(twoBlocks);
    editor.commands.setTextSelection({ from: 4, to: 10 });
    press("Backspace");
    expect(editor.getHTML()).toBe("<p>a `bf</p>");
  });

  it("typing over a selection from the previous paragraph into a capsule", () => {
    // p1: "xy" 1-3 | p2: "a " 5-7, code "bc" 7-9, " d" 9-11
    setup("<p>xy</p><p>a <code>bc</code> d</p>");
    editor.commands.setTextSelection({ from: 2, to: 8 });
    editor.view.dispatch(editor.state.tr.insertText("Z", 2, 8));
    expect(editor.getHTML()).toBe("<p>xZc` d</p>");
  });
});
