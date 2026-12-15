import { Extension, type Editor } from "@tiptap/core";
import type { Node, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import { isListItem, moveBlockTo } from "../components/block-handle/block-actions";

// Alt+ArrowUp / Alt+ArrowDown: the keyboard counterpart of "Move up" and
// "Move down" in the block menu.
export const MoveBlockShortcuts = Extension.create({
  name: "moveBlockShortcuts",

  addKeyboardShortcuts() {
    return {
      "Alt-ArrowUp": () => moveSelectedBlocks(this.editor, -1),
      "Alt-ArrowDown": () => moveSelectedBlocks(this.editor, 1),
    };
  },
});

// Sibling blocks that move as one: children first..last of parent, at from..to.
type BlockRun = { parent: Node; first: number; last: number; from: number; to: number };

// What the shortcuts move:
// - a selected node (image, divider, ...);
// - otherwise the list items the selection touches, within their list;
// - otherwise the top-level blocks it touches, a partly selected list counting whole.
// A list with every item selected moves as one block, like any other block.
export function selectedBlocks(editor: Editor): BlockRun | null {
  const { selection } = editor.state;
  if (selection instanceof NodeSelection) {
    const { $from } = selection;
    return blockRun($from, $from.depth, $from.index(), $from.index());
  }

  const { $from, $to } = selection;
  let depth = listOrDocument($from, $from.sharedDepth($to.pos));
  while (depth > 0 && $from.index(depth) === 0 && $to.index(depth) === $from.node(depth).childCount - 1) {
    depth = listOrDocument($from, depth - 1);
  }
  const first = $from.index(depth);
  // A selection ending between blocks (select all) stops before the next one.
  const last = $to.depth > depth ? $to.index(depth) : $to.index(depth) - 1;
  return last < first ? null : blockRun($from, depth, first, last);
}

// Moves the selected blocks past their neighbor. The neighbor is what actually
// moves, with the block menu's moveBlockTo, to their other side. The selected
// blocks stay intact, so the selection is rebuilt shifted by the neighbor's size,
// whatever its kind (text, node, table cells).
export function moveSelectedBlocks(editor: Editor, direction: -1 | 1) {
  const blocks = selectedBlocks(editor);
  if (!blocks) return false;
  const neighbor = blocks.parent.maybeChild(direction < 0 ? blocks.first - 1 : blocks.last + 1);
  if (!neighbor || (!neighbor.type.isInGroup("block") && !isListItem(neighbor))) return false;

  const { selection } = editor.state;
  const neighborPos = direction < 0 ? blocks.from - neighbor.nodeSize : blocks.to;
  const boundary = direction < 0 ? blocks.to : blocks.from;
  if (!moveBlockTo(editor, { node: neighbor, pos: neighborPos }, boundary)) return false;

  const shift = direction * neighbor.nodeSize;
  const { anchor, head, ...rest } = selection.toJSON();
  const restored = Selection.fromJSON(editor.state.doc, {
    ...rest,
    anchor: anchor + shift,
    ...(head !== undefined && { head: head + shift }),
  });
  editor.view.dispatch(editor.state.tr.setSelection(restored).scrollIntoView());
  return true;
}

// The nearest depth at or above `depth` that holds list items, else the document.
function listOrDocument($pos: ResolvedPos, depth: number) {
  while (depth > 0 && !isList($pos.node(depth))) depth--;
  return depth;
}

function isList(node: Node) {
  return node.firstChild !== null && isListItem(node.firstChild);
}

function blockRun($pos: ResolvedPos, depth: number, first: number, last: number): BlockRun {
  return {
    parent: $pos.node(depth),
    first,
    last,
    from: $pos.posAtIndex(first, depth),
    to: $pos.posAtIndex(last + 1, depth),
  };
}
