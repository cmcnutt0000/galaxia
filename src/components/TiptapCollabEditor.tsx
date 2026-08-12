"use client";

/**
 * TiptapCollabEditor — Tiptap (rich WYSIWYG) + Yjs real-time collaboration.
 *
 * Same drop-in props as the old CodeMirror CollabEditor, but keeps full
 * formatting (headings, bold/italic, lists, checkboxes, code, quotes…) AND
 * gives live multi-user editing with colored remote carets/selections.
 *
 * Content is stored as Markdown (via tiptap-markdown), matching how notes/wiki
 * pages persist + render. The shared Yjs doc is seeded once from the DB markdown;
 * onChange emits markdown for the caller to autosave to Turso (the y-websocket
 * doc is ephemeral, so Turso remains the durable copy).
 */

import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { getYjsUrl } from "@/lib/yjs-url";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "tiptap-markdown";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { pickUserColor } from "@/lib/presence-colors";

const WS_URL = getYjsUrl();

const pickColor = pickUserColor;

/** Imperative handle the host can call to inject content (e.g. a transcript). */
export interface TiptapEditorHandle {
  /** Append markdown to the end of the document, preserving formatting. */
  appendMarkdown: (md: string) => void;
}

interface TiptapCollabEditorProps {
  docId: string;
  fieldName: string;
  initialValue: string;
  user: { name: string; email: string };
  onChange?: (value: string) => void;
  placeholder?: string;
  className?: string;
  /** Show the "Live/Connecting" pill. Turn off when the host already shows a
   *  connection indicator (e.g. Notes has one in its header). Default true. */
  showStatus?: boolean;
  /** Called with the editor handle once ready, and with null on teardown.
   *  Used instead of a ref because this component is loaded via next/dynamic. */
  onEditorReady?: (handle: TiptapEditorHandle | null) => void;
}

export default function TiptapCollabEditor({
  docId,
  fieldName,
  initialValue,
  user,
  onChange,
  placeholder,
  className,
  showStatus = true,
  onEditorReady,
}: TiptapCollabEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onReadyRef = useRef(onEditorReady);
  onReadyRef.current = onEditorReady;
  const [connected, setConnected] = useState(false);
  const [users, setUsers] = useState(1);

  useEffect(() => {
    if (!containerRef.current || !docId || !WS_URL) return;

    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL, docId, ydoc);
    const color = pickColor(user.email);

    const editor = new Editor({
      element: containerRef.current,
      extensions: [
        // Collaboration provides its own (Yjs-based) undo/redo, so disable
        // StarterKit's history to avoid a double-history conflict.
        StarterKit.configure({ undoRedo: false }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Placeholder.configure({ placeholder: placeholder || "Start writing..." }),
        Markdown.configure({ html: false, transformPastedText: true, transformCopiedText: true }),
        Collaboration.configure({ document: ydoc, field: fieldName }),
        CollaborationCaret.configure({ provider, user: { name: user.name, color } }),
      ],
      editorProps: { attributes: { class: "rich-editor-content" } },
      onUpdate: ({ editor }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const md = (editor.storage as any).markdown?.getMarkdown?.() ?? editor.getHTML();
        onChangeRef.current?.(md);
      },
    });

    provider.on("status", ({ status }: { status: string }) => setConnected(status === "connected"));
    const updateUsers = () => setUsers(provider.awareness.getStates().size);
    provider.awareness.on("change", updateUsers);
    updateUsers();

    // Expose an imperative append for the host (e.g. dropping in a transcript).
    // Appends to the end as markdown so formatting (speaker bold) is preserved.
    onReadyRef.current?.({
      appendMarkdown: (md: string) => {
        if (!md.trim()) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mdStore = (editor.storage as any).markdown;
        const current: string = mdStore?.getMarkdown?.() ?? "";
        const combined = current.trim() ? `${current.replace(/\s+$/, "")}\n\n${md}` : md;
        editor.commands.setContent(combined);
        const next: string = mdStore?.getMarkdown?.() ?? combined;
        onChangeRef.current?.(next);
      },
    });

    // Seed the shared doc from the DB markdown exactly once per room.
    provider.on("sync", (isSynced: boolean) => {
      if (!isSynced) return;
      const meta = ydoc.getMap("meta");
      if (!meta.get("seeded")) {
        meta.set("seeded", true);
        if (initialValue) editor.commands.setContent(initialValue);
      }
    });

    return () => {
      onReadyRef.current?.(null);
      editor.destroy();
      provider.awareness.off("change", updateUsers);
      provider.disconnect();
      provider.destroy();
      ydoc.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, fieldName, user.name, user.email]);

  return (
    <div className={`relative ${className || ""}`}>
      <div className="absolute right-2 top-2 z-10 flex items-center gap-2">
        {users > 1 && (
          <span className="flex items-center gap-1 rounded-full bg-hblue-50/80 px-2 py-0.5 text-[9px] font-medium text-hblue-600 backdrop-blur">
            {users} editing
          </span>
        )}
        {showStatus && !connected && (
          <span className="flex items-center gap-1 rounded-full bg-surface/80 px-2 py-0.5 text-[9px] backdrop-blur">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-danger" />
            <span className="text-danger">Connecting</span>
          </span>
        )}
      </div>
      <div ref={containerRef} className="h-full overflow-y-auto" />
    </div>
  );
}
