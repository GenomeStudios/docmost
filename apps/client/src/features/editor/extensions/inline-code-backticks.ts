import { Extension, type Editor } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { closeHistory } from "@tiptap/pm/history";
import { Mark, type MarkType, type Node, type ResolvedPos, type Slice } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import "./inline-code-backticks.css";

// =============================================================================
//  Inline code backticks
//
//  While the page is being edited, every inline code run shows its markdown
//  backticks as borders inside the code box: (`like this`). They behave like
//  characters. Each backtick has one caret stop on each side, one arrow press
//  apart:
//
//      |(`code`)   (`|code`)   (`code|`)   (`code`)|
//
//  Typing between the backticks extends the code, outside them is plain text.
//  Every typed, deleted or cut backtick makes the line be read again like
//  markdown, its backticks pairing left to right: deleting a backtick unwraps
//  its code (its partner pairs again or stays a character), and a typed one
//  opens, closes or splits code.
//
//  The backticks are decorations only. The document stores inline code as the
//  code mark, so saved pages, other readers, search and export never see them,
//  and Viewing mode shows plain code. At a backtick the browser's own caret is
//  hidden and drawn here instead, because the browser cannot be told which of
//  the two stops at the same document position it should draw.
//
//  Plan: .serena/memories/inline-code-backticks/plan.md (stages I.1 - I.4).
// =============================================================================

export const inlineCodeBackticksKey = new PluginKey<DecorationSet>("inlineCodeBackticks");

export const InlineCodeBackticks = Extension.create({
  name: "inlineCodeBackticks",

  // Ahead of the default keymaps, so arrows and deletes reach a backtick first.
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      ArrowLeft: () => stepAcrossBacktick(this.editor, -1),
      ArrowRight: () => stepAcrossBacktick(this.editor, 1),
      Backspace: () => deleteAtBacktick(this.editor, -1),
      Delete: () => deleteAtBacktick(this.editor, 1),
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin<DecorationSet>({
        key: inlineCodeBackticksKey,

        state: {
          init: (_, state) => backtickDecorations(state.doc),
          apply: (tr, decorations) => (tr.docChanged ? backtickDecorations(tr.doc) : decorations),
        },

        appendTransaction: (transactions, oldState, newState) =>
          editor.isEditable ? unwrapCrossedRuns(transactions, oldState, newState) : null,

        props: {
          // Read on every view update, including setEditable, so switching to
          // Viewing removes the backticks at once.
          decorations: (state) => {
            if (!editor.isEditable) return DecorationSet.empty;
            const backticks = inlineCodeBackticksKey.getState(state)!;
            const edge = edgeAt(state);
            return edge ? backticks.add(state.doc, [caretWidget(edge)]) : backticks;
          },

          // At a backtick, hide the browser's caret; caretWidget draws it.
          attributes: (state): Record<string, string> =>
            editor.isEditable && edgeAt(state) ? { class: "inline-code-at-edge" } : {},

          handleClick: (view, pos, event) => clickAtEdge(view, pos, event),

          // Only typed text: pasted text and loaded pages never pair.
          handleTextInput: (view, from, to, text) =>
            text === "`" && from === to && editor.isEditable ? typeBacktick(view, from) : false,

          transformCopied: (slice, view) => (editor.isEditable ? copyWithBackticks(slice, view) : slice),
        },
      }),
    ];
  },
});

// =============================================================================
//  Finding code runs
// =============================================================================

// A run is consecutive text with the code mark inside one textblock.
type CodeRun = { from: number; to: number; mark: Mark };

export function findCodeRuns(doc: Node): CodeRun[] {
  const codeType = doc.type.schema.marks.code;
  if (!codeType) return [];

  const runs: CodeRun[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false; // code blocks have no inline code
    collectRuns(node, pos + 1, codeType, runs);
    return false;
  });
  return runs;
}

function collectRuns(textblock: Node, start: number, codeType: MarkType, runs: CodeRun[]) {
  let run: CodeRun | null = null;
  let pos = start;

  for (let i = 0; i < textblock.childCount; i++) {
    const child = textblock.child(i);
    const mark = codeMarkOf(child, codeType);
    if (mark && run) run.to = pos + child.nodeSize;
    else if (mark) run = { from: pos, to: pos + child.nodeSize, mark };
    else if (run) {
      runs.push(run);
      run = null;
    }
    pos += child.nodeSize;
  }

  if (run) runs.push(run);
}

function codeMarkOf(node: Node | null | undefined, codeType: MarkType) {
  return node?.isText ? codeType.isInSet(node.marks) : undefined;
}

// =============================================================================
//  Edges: a caret next to a backtick
// =============================================================================

// An edge is a position at the start ("open") or end ("close") of a run.
// Inside means the caret is on the code's side of the backtick, so typing
// extends the code. It is read from the marks typing would use there.
type EdgeKind = "open" | "close";
type Edge = { kind: EdgeKind; from: number; to: number; mark: Mark; inside: boolean };

function edgeKindAt($pos: ResolvedPos): { kind: EdgeKind; mark: Mark } | null {
  const codeType = $pos.doc.type.schema.marks.code;
  if (!codeType || !$pos.parent.inlineContent) return null;
  const before = codeMarkOf($pos.nodeBefore, codeType);
  const after = codeMarkOf($pos.nodeAfter, codeType);
  if (before && !after) return { kind: "close", mark: before };
  if (after && !before) return { kind: "open", mark: after };
  return null;
}

function cursorOf(state: EditorState) {
  return state.selection instanceof TextSelection ? state.selection.$cursor : null;
}

function edgeAt(state: EditorState): Edge | null {
  const $cursor = cursorOf(state);
  const found = $cursor && edgeKindAt($cursor);
  if (!found) return null;

  const { from, to } = runBounds($cursor, found.kind);
  const marks = state.storedMarks ?? $cursor.marks();
  return { ...found, from, to, inside: found.mark.isInSet(marks) };
}

// The run touching an edge: before a closing edge, after an opening one.
function runBounds($pos: ResolvedPos, kind: EdgeKind) {
  const codeType = $pos.doc.type.schema.marks.code;
  const parent = $pos.parent;
  let from = $pos.pos;
  let to = $pos.pos;

  if (kind === "close") {
    for (let i = $pos.index() - 1; i >= 0 && codeMarkOf(parent.child(i), codeType); i--) {
      from -= parent.child(i).nodeSize;
    }
  } else {
    for (let i = $pos.index(); i < parent.childCount && codeMarkOf(parent.child(i), codeType); i++) {
      to += parent.child(i).nodeSize;
    }
  }
  return { from, to };
}

// Whether the backtick at an edge lies in the given direction from the caret:
// before a closing backtick when inside, before an opening one when outside.
function backtickToward(edge: Edge, dir: -1 | 1) {
  const backtickOnRight = edge.kind === "close" ? edge.inside : !edge.inside;
  return backtickOnRight === (dir > 0);
}

// Arriving at an edge, the caret lands on the side it comes from: moving right
// onto a closing backtick lands inside, onto an opening one outside.
function arrivesInside(kind: EdgeKind, dir: -1 | 1) {
  return (kind === "close") === (dir > 0);
}

// The marks typing uses at an edge, with or without the run's code mark.
function marksForSide(marks: readonly Mark[], codeMark: Mark, inside: boolean) {
  return inside ? codeMark.addToSet(marks) : codeMark.removeFromSet(marks);
}

// One character (code point) or inline node away, inside the same textblock.
function nextCaretPos($cursor: ResolvedPos, dir: -1 | 1): number | null {
  const node = dir > 0 ? $cursor.nodeAfter : $cursor.nodeBefore;
  if (!node) return null; // at the edge of the textblock: the default move
  if (!node.isText) return $cursor.pos + dir * node.nodeSize;

  const text = node.text ?? "";
  const char = dir > 0 ? String.fromCodePoint(text.codePointAt(0) ?? 0) : [...text].pop() ?? "";
  return $cursor.pos + dir * char.length;
}

// =============================================================================
//  Arrow keys: one stop on each side of every backtick
// =============================================================================

function stepAcrossBacktick(editor: Editor, dir: -1 | 1) {
  const { state, view } = editor;
  const $cursor = cursorOf(state);
  if (!editor.isEditable || !$cursor) return false;

  // At a backtick: cross it, staying at the same position.
  const edge = edgeAt(state);
  if (edge && backtickToward(edge, dir)) {
    const marks = state.storedMarks ?? $cursor.marks();
    view.dispatch(state.tr.setStoredMarks(marksForSide(marks, edge.mark, !edge.inside)));
    return true;
  }

  // One character from a backtick: land on the side the caret comes from.
  const target = nextCaretPos($cursor, dir);
  if (target === null) return false;
  const $target = state.doc.resolve(target);
  const arriving = edgeKindAt($target);
  if (!arriving) return false;

  const inside = arrivesInside(arriving.kind, dir);
  const tr = state.tr.setSelection(TextSelection.create(state.doc, target));
  view.dispatch(tr.setStoredMarks(marksForSide($target.marks(), arriving.mark, inside)).scrollIntoView());
  return true;
}

// =============================================================================
//  The line as markdown: backticks are re-read after every backtick edit
// =============================================================================

// A stretch is the text of a textblock between inline nodes (mention, image,
// line break) or the block's edges. Read as markdown source, each code run in
// it is `text` and each typed backtick is itself. After a backtick is typed,
// deleted or cut, the stretch is read again and its backticks pair up left to
// right, so the code always follows the backticks:
//   typing ` after the 1 of (`123`)            gives (`1`)23`
//   deleting the middle ` of (`code`) text `    gives (`code text `)
type Token = { ch: string; marks: readonly Mark[]; backtick: boolean; border?: EdgeKind };
type Source = { from: number; to: number; tokens: Token[] };
type Caret = { pos: number; inside: boolean | null };

function readSource(doc: Node, pos: number): Source | null {
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  const codeType = doc.type.schema.marks.code;
  if (!codeType || !parent.inlineContent || parent.type.spec.code) return null;

  let start = 0;
  let end = 0;
  let nodes: Node[] = [];
  for (let i = 0; i <= parent.childCount; i++) {
    const child = i < parent.childCount ? parent.child(i) : null;
    if (child?.isText) {
      nodes.push(child);
      end += child.nodeSize;
      continue;
    }
    if ($pos.parentOffset >= start && $pos.parentOffset <= end) {
      return { from: $pos.start() + start, to: $pos.start() + end, tokens: tokensOf(nodes, codeType) };
    }
    if (!child) break;
    end += child.nodeSize;
    start = end;
    nodes = [];
  }
  return null;
}

// One token per document position (UTF-16 unit), plus a zero-width border
// backtick at each end of every code run.
function tokensOf(nodes: Node[], codeType: MarkType): Token[] {
  return nodes.flatMap((node): Token[] => {
    const code = Boolean(codeType.isInSet(node.marks));
    const chars = (node.text ?? "").split("").map((ch) => ({
      ch,
      marks: code ? [] : node.marks,
      backtick: ch === "`",
    }));
    if (!code) return chars;
    return [
      { ch: "`", marks: [], backtick: true, border: "open" },
      ...chars,
      { ch: "`", marks: [], backtick: true, border: "close" },
    ];
  });
}

// The token index for a document position. At a code edge, `inside` says on
// which side of the border backtick the position is.
function sourceIndexAt(source: Source, pos: number, inside: boolean): number {
  const offset = pos - source.from;
  let docOffset = 0;
  for (let i = 0; i < source.tokens.length; i++) {
    const { border } = source.tokens[i];
    if (docOffset === offset) {
      if (border === "open") return inside ? i + 1 : i;
      if (border === "close") return inside ? i : i + 1;
      return i;
    }
    if (!border) docOffset += 1;
  }
  return source.tokens.length;
}

// Left to right, like markdown. A backtick right after a closing one cannot
// open (the two code runs would merge into one), and one right after an
// opening one cannot close (empty code): the earlier one stays a character.
function pairBackticks(tokens: Token[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  let open = -1;
  let lastClose = -2;
  tokens.forEach((token, i) => {
    if (!token.backtick) return;
    if (open < 0) {
      if (i !== lastClose + 1) open = i;
    } else if (i === open + 1) {
      open = i;
    } else {
      pairs.push([open, i]);
      lastClose = i;
      open = -1;
    }
  });
  return pairs;
}

// Rebuilds the stretch from tokens: paired backticks become the borders of
// code, unpaired ones plain characters. Returns where a token index lands,
// and on which side of a border it sits.
function writeSource(tr: Transaction, source: Source, tokens: Token[], caretIndex: number): Caret {
  const schema = tr.doc.type.schema;
  const codeMark = schema.marks.code.create();
  const borderAt = new Map<number, EdgeKind>();
  for (const [open, close] of pairBackticks(tokens)) {
    borderAt.set(open, "open");
    borderAt.set(close, "close");
  }

  const nodes: Node[] = [];
  let text = "";
  let marks: readonly Mark[] | null = null;
  let inCode = false;
  let offset = 0;
  let caretOffset = 0;

  tokens.forEach((token, i) => {
    if (i === caretIndex) caretOffset = offset;
    const border = borderAt.get(i);
    if (border) {
      inCode = border === "open";
      return;
    }
    const tokenMarks = inCode ? [codeMark] : token.marks;
    if (marks && !Mark.sameSet(marks, tokenMarks)) {
      nodes.push(schema.text(text, marks));
      text = "";
    }
    marks = tokenMarks;
    text += token.ch;
    offset += 1;
  });
  if (caretIndex >= tokens.length) caretOffset = offset;
  if (text && marks) nodes.push(schema.text(text, marks));
  tr.replaceWith(source.from, source.to, nodes);

  const after = borderAt.get(caretIndex);
  const before = borderAt.get(caretIndex - 1);
  const inside =
    after === "open" ? false : before === "open" ? true : after === "close" ? true : before === "close" ? false : null;
  return { pos: source.from + caretOffset, inside };
}

function placeCaret(tr: Transaction, caret: Caret) {
  tr.setSelection(TextSelection.create(tr.doc, caret.pos));
  if (caret.inside === null) return;
  const codeMark = tr.doc.type.schema.marks.code.create();
  tr.setStoredMarks(marksForSide(tr.doc.resolve(caret.pos).marks(), codeMark, caret.inside));
}

// =============================================================================
//  Typing a backtick
// =============================================================================

// Outside code and inside it alike, a typed backtick joins the stretch and
// the stretch is re-read: it opens or closes code, splits code it lands in,
// or stays a plain character. In code blocks it is an ordinary character.
function typeBacktick(view: EditorView, pos: number) {
  const { state } = view;
  const source = readSource(state.doc, pos);
  if (!source) return false;

  const caret = sourceIndexAt(source, pos, edgeAt(state)?.inside ?? false);
  const marks = state.schema.marks.code.removeFromSet(state.storedMarks ?? state.doc.resolve(pos).marks());
  const typed: Token = { ch: "`", marks, backtick: true };
  const tokens = [...source.tokens.slice(0, caret), typed, ...source.tokens.slice(caret)];

  const tr = state.tr;
  placeCaret(tr, writeSource(tr, source, tokens, caret + 1));
  dispatchAsOwnUndoStep(view, tr.scrollIntoView());
  return true;
}

// =============================================================================
//  Backspace and Delete next to a backtick
// =============================================================================

// A backtick next to the caret - a drawn border or a typed one - is removed
// and the stretch re-read: (`code`)| Backspace -> `code|, and its other
// backtick pairs again where it can. Any other character next to a drawn
// backtick is deleted here too, so the caret keeps its side of the backtick
// instead of the browser picking one.
function deleteAtBacktick(editor: Editor, dir: -1 | 1) {
  const { state, view } = editor;
  const $cursor = cursorOf(state);
  if (!editor.isEditable || !$cursor) return false;

  const edge = edgeAt(state);
  if (removeBacktick(view, $cursor.pos, edge?.inside ?? false, dir)) return true;

  const target = nextCaretPos($cursor, dir);
  if (target === null) return false;
  const from = Math.min($cursor.pos, target);
  const tr = state.tr.delete(from, Math.max($cursor.pos, target));

  const $caret = tr.doc.resolve(from);
  const landing = edgeKindAt($caret);
  if (!landing) return false; // not next to a backtick afterwards: the default deletion

  const inside = edge ? edge.inside : arrivesInside(landing.kind, dir);
  tr.setSelection(TextSelection.create(tr.doc, from));
  view.dispatch(tr.setStoredMarks(marksForSide($caret.marks(), landing.mark, inside)).scrollIntoView());
  return true;
}

function removeBacktick(view: EditorView, pos: number, inside: boolean, dir: -1 | 1) {
  const { state } = view;
  const source = readSource(state.doc, pos);
  if (!source) return false;

  const caret = sourceIndexAt(source, pos, inside);
  const at = dir < 0 ? caret - 1 : caret;
  if (!source.tokens[at]?.backtick) return false;

  const tr = state.tr;
  const tokens = source.tokens.filter((_, i) => i !== at);
  placeCaret(tr, writeSource(tr, source, tokens, at));
  dispatchAsOwnUndoStep(view, tr.scrollIntoView());
  return true;
}

// =============================================================================
//  Undo: every backtick edit is a step of its own
// =============================================================================

// Ctrl+Z undoes only the last backtick edit. Without this, removing a
// backtick and typing it back fall into one undo step, which changes nothing
// when undone. The page editor's undo is the collaborative (Yjs) undo
// manager, which groups changes made close together; plain editors use
// prosemirror-history, which closeHistory separates.
function dispatchAsOwnUndoStep(view: EditorView, tr: Transaction) {
  const undoManager = yUndoPluginKey.getState(view.state)?.undoManager;
  undoManager?.stopCapturing();
  view.dispatch(closeHistory(tr));
  undoManager?.stopCapturing();
}

// =============================================================================
//  Selections across a backtick: the backtick is part of the selection
// =============================================================================

// A selection that holds one border of a run but not the other crosses it:
// the backtick it holds counts as selected text. A selection holding both
// borders keeps the whole run as code; one strictly inside a run (no
// backtick) keeps its part as code too.
type CrossedRun = { run: CodeRun; border: EdgeKind };

function crossedRuns(doc: Node, from: number, to: number): CrossedRun[] {
  return findCodeRuns(doc).flatMap((run): CrossedRun[] => {
    if (run.from < from && from < run.to && to >= run.to) return [{ run, border: "close" }];
    if (from <= run.from && run.from < to && to < run.to) return [{ run, border: "open" }];
    return [];
  });
}

// Removing such a selection - cut, Backspace/Delete, typing or pasting over
// it - removes the backtick with it: what is left of the run keeps only its
// other backtick, as a character, and the stretch is re-read. Runs in the
// same transaction as the removal, so one undo restores both. Changes from
// other collaborators and undo/redo are left alone.
function unwrapCrossedRuns(transactions: readonly Transaction[], oldState: EditorState, newState: EditorState) {
  const selection = oldState.selection;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  if (!transactions.some((tr) => tr.docChanged)) return null;
  if (transactions.some((tr) => isChangeOrigin(tr) || tr.getMeta("history$"))) return null;

  const mapping = new Mapping();
  transactions.forEach((tr) => mapping.appendMapping(tr.mapping));
  const { from, to } = selection;
  const removed = mapping.mapResult(from, 1).deletedAfter && mapping.mapResult(to, -1).deletedBefore;
  if (!removed) return null;

  const crossed = crossedRuns(oldState.doc, from, to);
  if (crossed.length === 0) return null;

  const codeType = newState.schema.marks.code;
  const tr = newState.tr;
  const toNow = (pos: number, assoc: -1 | 1) => tr.mapping.map(mapping.map(pos, assoc), assoc);

  // What is left of each crossed run loses its code, together with whatever
  // was typed or pasted in place of the selection (typing at the start of the
  // selection would otherwise inherit the code). The backtick the run keeps
  // becomes a typed character.
  const kept: Array<{ pos: number; step: number }> = [];
  for (const { run, border } of crossed) {
    const keepsOpening = border === "close";
    const start = keepsOpening ? toNow(run.from, 1) : toNow(from, -1);
    const end = keepsOpening ? toNow(to, -1) : toNow(run.to, -1);
    if (end <= start) continue;
    const keptAt = keepsOpening ? start : end;
    tr.removeMark(start, end, codeType).insertText("`", keptAt);
    kept.push({ pos: keptAt, step: tr.steps.length });
  }

  // Then each stretch holding a kept backtick is re-read.
  for (const { pos, step } of kept) {
    const source = readSource(tr.doc, tr.mapping.slice(step).map(pos));
    if (!source) continue;
    const head = tr.selection.head;
    const holdsCaret = head >= source.from && head <= source.to;
    const caret = writeSource(tr, source, source.tokens, holdsCaret ? sourceIndexAt(source, head, false) : -1);
    if (holdsCaret) placeCaret(tr, caret);
  }
  return tr;
}

// The clipboard gets the same reading: a crossed run's copied part is plain
// text, with the backtick the selection holds as a real character.
// (`co|de`) with "co" selected copies as "co" code; |text (`co| copies as
// "text `co". Code copied from other apps keeps its formatting.
function copyWithBackticks(slice: Slice, view: EditorView): Slice {
  const selection = view.state.selection;
  if (!(selection instanceof TextSelection) || selection.empty) return slice;

  const { from, to } = selection;
  const crossed = crossedRuns(view.state.doc, from, to);
  if (crossed.length === 0) return slice;

  const codeType = view.state.schema.marks.code;
  const tr = view.state.tr;
  for (const { run, border } of crossed) {
    if (border === "close") {
      const end = tr.mapping.map(run.to);
      tr.removeMark(tr.mapping.map(from), end, codeType).insertText("`", end);
    } else {
      const start = tr.mapping.map(run.from);
      tr.removeMark(start, tr.mapping.map(to), codeType).insertText("`", start);
    }
  }
  return tr.doc.slice(tr.mapping.map(from, -1), tr.mapping.map(to, 1), true);
}

// =============================================================================
//  Clicks: landing on the right side of a backtick
// =============================================================================

// A click on a backtick lands on its nearer side; a click on the code text
// lands inside the code; anywhere else outside it.
function clickAtEdge(view: EditorView, pos: number, event: MouseEvent) {
  if (!view.editable || event.shiftKey || event.detail > 1 || !view.state.selection.empty) return false;

  const $pos = view.state.doc.resolve(pos);
  const edge = edgeKindAt($pos);
  if (!edge) return false;

  const inside = clickedInside(edge.kind, event);
  const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, pos));
  view.dispatch(tr.setStoredMarks(marksForSide($pos.marks(), edge.mark, inside)));
  return true;
}

function clickedInside(kind: EdgeKind, event: MouseEvent) {
  const target = event.target instanceof Element ? event.target : null;
  const backtickEl = target?.closest(".inline-code-backtick");
  if (backtickEl) {
    const { left, width } = backtickEl.getBoundingClientRect();
    const onLeftHalf = event.clientX < left + width / 2;
    return kind === "close" ? onLeftHalf : !onLeftHalf;
  }
  return Boolean(target?.closest("code"));
}

// =============================================================================
//  Drawing the backticks and the caret
// =============================================================================

// Each run gets an opening and a closing backtick, rendered with the code mark
// so both sit inside the code box.
function backtickDecorations(doc: Node): DecorationSet {
  const decorations = findCodeRuns(doc).flatMap(({ from, to, mark }) => [
    Decoration.widget(from, () => backtick("open"), { side: 1, marks: [mark], key: "backtick-open" }),
    Decoration.widget(to, () => backtick("close"), { side: -1, marks: [mark], key: "backtick-close" }),
  ]);
  return DecorationSet.create(doc, decorations);
}

// The drawn caret for each of the four stops. Widgets at one position are laid
// out in order of side; inside stops carry the code mark so they sit in the box:
//   |(`   is side -1 before the opening backtick (side 1), outside the box
//   (`|   is side  2 after it, inside the box
//   |`)   is side -2 before the closing backtick (side -1), inside the box
//   `)|   is side  1 after it, outside the box
function caretWidget(edge: Edge) {
  const pos = edge.kind === "open" ? edge.from : edge.to;
  const side = edge.kind === "open" ? (edge.inside ? 2 : -1) : edge.inside ? -2 : 1;
  return Decoration.widget(pos, drawnCaret, {
    side,
    marks: edge.inside ? [edge.mark] : [],
    key: `caret-${edge.kind}-${edge.inside ? "inside" : "outside"}`,
  });
}

function backtick(kind: EdgeKind) {
  const span = document.createElement("span");
  span.className = `inline-code-backtick inline-code-backtick-${kind}`;
  span.textContent = "`";
  span.contentEditable = "false";
  span.setAttribute("aria-hidden", "true");
  return span;
}

function drawnCaret() {
  const span = document.createElement("span");
  span.className = "inline-code-caret";
  span.contentEditable = "false";
  span.setAttribute("aria-hidden", "true");
  return span;
}
