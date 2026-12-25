import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { Block } from '../../../../shared/document.ts';
import { documentOf, type LpEditor } from '../../editor/schema.tsx';
import { notifySaved } from '../../lib/events.ts';
import { DaySync, type SyncState } from '../../sync.ts';

export type DayMeta = { modul?: string } & Record<string, unknown>;

/** How often an open, unchanged day asks the server whether another device changed it. */
const POLL_MS = 20_000;

/**
 * Connects one day page to its DaySync (sync.ts): loads it, passes every edit on, applies changes
 * from other devices to the editor, and sends what is pending when the tab is hidden or closed.
 */
export function useDaySync(date: string, editorRef: RefObject<LpEditor | null>) {
  const [state, setState] = useState<SyncState>({ status: 'laden', savedAt: null, notice: null });
  const [initialDoc, setInitialDoc] = useState<unknown[] | null>(null);
  const [doc, setDoc] = useState<Block[]>([]);
  const [meta, setMeta] = useState<DayMeta>({});
  const syncRef = useRef<DaySync | null>(null);
  const metaRef = useRef<DayMeta>({});
  // true while a remote version is written into the editor, so that write is not sent back as an edit
  const applyingRemote = useRef(false);

  const showMeta = useCallback((next: DayMeta) => {
    metaRef.current = next;
    setMeta(next);
  }, []);

  useEffect(() => {
    const sync = new DaySync(
      date,
      (next) => {
        setState(next);
        if (next.status === 'gespeichert') notifySaved();
      },
      (remoteDoc, remoteMeta) => {
        showMeta(remoteMeta as DayMeta);
        setDoc(remoteDoc as Block[]);
        const editor = editorRef.current;
        if (!editor) return;
        applyingRemote.current = true;
        try {
          editor.replaceBlocks(editor.document, (remoteDoc.length ? remoteDoc : [{ type: 'paragraph' }]) as never);
        } finally {
          applyingRemote.current = false;
        }
      },
    );
    syncRef.current = sync;
    let alive = true;
    void sync.load().then((loaded) => {
      if (!alive) return;
      showMeta(loaded.meta as DayMeta);
      setDoc(loaded.doc as Block[]);
      setInitialDoc(loaded.doc);
    });

    const poll = window.setInterval(() => document.visibilityState === 'visible' && void sync.poll(), POLL_MS);
    const onVisibility = () => (document.visibilityState === 'hidden' ? void sync.flush() : void sync.poll());
    const onPageHide = () => void sync.flush();
    const onOnline = () => sync.retryNow();
    // the browser shows its own "leave page?" prompt only when text would really be lost
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (sync.atRisk) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    return () => {
      alive = false;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('beforeunload', onBeforeUnload);
      sync.dispose();
    };
  }, [date, editorRef, showMeta]);

  const onEditorChange = useCallback((editor: LpEditor) => {
    if (applyingRemote.current) return;
    const next = documentOf(editor);
    setDoc(next);
    syncRef.current?.change(next, metaRef.current);
  }, []);

  const changeMeta = useCallback(
    (next: DayMeta) => {
      showMeta(next);
      const sync = syncRef.current;
      if (sync) sync.change((editorRef.current?.document as unknown[] | undefined) ?? sync.doc, next);
    },
    [editorRef, showMeta],
  );

  return { state, initialDoc, doc, meta, onEditorChange, changeMeta, syncRef };
}
