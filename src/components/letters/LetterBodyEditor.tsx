"use client";
import { useEffect } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import type { JNode } from "@/lib/officialLetters";

// The body of an official letter. It offers only what the PDF draws (lib/pdf/officialLetter.ts): paragraphs, one heading size, bold, italic,
// underline, bullet and numbered lists, and tables (a shaded header row, add / remove rows and columns, drag a column edge to resize).
const EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [3] }, code: false, codeBlock: false, blockquote: false, strike: false, link: false }),
  TableKit.configure({ table: { resizable: true, cellMinWidth: 40 } }),
];

export default function LetterBodyEditor({ value, onChange, editable = true }: { value: JNode; onChange?: (v: JNode) => void; editable?: boolean }) {
  const editor = useEditor({
    extensions: EXTENSIONS, content: value, editable, immediatelyRender: false, shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: "letter-body focus:outline-none min-h-[14rem]", "aria-label": "Letter body" } },
    onUpdate: ({ editor: e }) => onChange?.(e.getJSON() as JNode),
  });
  useEffect(() => { editor?.setEditable(editable); }, [editor, editable]);
  if (!editor) return <div className="min-h-[14rem]" />;
  return (
    <div>
      {editable && <Toolbar e={editor} />}
      <EditorContent editor={editor} />
    </div>);
}

/** The list buttons. With the cursor at the end of a paragraph just written (not in a list, nothing selected), the list starts on a new line below it,
 *  as in Word, instead of turning that whole paragraph into the first point. Anywhere else (an empty line, a selection, inside a list) it switches as usual. */
export function list(e: Editor, kind: "bulletList" | "orderedList") {
  const { selection } = e.state; const { $from, empty } = selection; const p = $from.parent;
  const atEnd = empty && p.type.name === "paragraph" && p.content.size > 0 && $from.parentOffset === p.content.size;
  const inList = e.isActive("bulletList") || e.isActive("orderedList");
  const chain = e.chain().focus(); if (atEnd && !inList) chain.splitBlock();
  (kind === "bulletList" ? chain.toggleBulletList() : chain.toggleOrderedList()).run();
}

function Toolbar({ e }: { e: Editor }) {
  const c = () => e.chain().focus();
  const inTable = e.isActive("table");
  const B = ({ on, label, title, run, disabled }: { on?: boolean; label: React.ReactNode; title: string; run: () => void; disabled?: boolean }) => (
    <button type="button" title={title} aria-label={title} aria-pressed={on} disabled={disabled} onMouseDown={(ev) => ev.preventDefault()} onClick={run}
      className={`h-8 min-w-8 px-2 rounded-md text-sm border ${on ? "bg-[#1e4fa3] text-white border-[#1e4fa3]" : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"} disabled:opacity-40`}>{label}</button>);
  const sep = <span className="w-px h-6 bg-slate-200 mx-1" aria-hidden />;
  return (
    <div className="sticky top-0 z-10 -mx-1 mb-3 px-1 py-1.5 bg-white/95 backdrop-blur border-b border-slate-200 flex flex-wrap items-center gap-1" role="toolbar" aria-label="Formatting">
      <B title="Bold (Ctrl+B)" label={<b>B</b>} on={e.isActive("bold")} run={() => c().toggleBold().run()} />
      <B title="Italic (Ctrl+I)" label={<i>I</i>} on={e.isActive("italic")} run={() => c().toggleItalic().run()} />
      <B title="Underline (Ctrl+U)" label={<u>U</u>} on={e.isActive("underline")} run={() => c().toggleUnderline().run()} />
      {sep}
      <B title="Heading" label="H" on={e.isActive("heading")} run={() => c().toggleHeading({ level: 3 }).run()} />
      <B title="Bullet list" label="• List" on={e.isActive("bulletList")} run={() => list(e, "bulletList")} />
      <B title="Numbered list" label="1. List" on={e.isActive("orderedList")} run={() => list(e, "orderedList")} />
      {sep}
      {!inTable ? <B title="Insert a table (3 columns, a header row and 2 rows)" label="▦ Table" run={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} /> : <>
        <B title="Add a row below" label="+ Row" run={() => c().addRowAfter().run()} />
        <B title="Add a column to the right" label="+ Column" run={() => c().addColumnAfter().run()} />
        <B title="Remove this row" label="− Row" run={() => c().deleteRow().run()} />
        <B title="Remove this column" label="− Column" run={() => c().deleteColumn().run()} />
        <B title="Shade the first row as the header" label="Header row" on={e.isActive("tableHeader")} run={() => c().toggleHeaderRow().run()} />
        <B title="Delete the table" label="Delete table" run={() => { if (confirm("Delete this table?")) c().deleteTable().run(); }} />
      </>}
      {sep}
      <B title="Undo (Ctrl+Z)" label="↶" disabled={!e.can().undo()} run={() => c().undo().run()} />
      <B title="Redo (Ctrl+Shift+Z)" label="↷" disabled={!e.can().redo()} run={() => c().redo().run()} />
    </div>);
}
