import { syntaxHighlighter } from '@blocknote/code-block';
import { filterSuggestionItems } from '@blocknote/core';
import { SideMenuExtension } from '@blocknote/core/extensions';
import { de } from '@blocknote/core/locales';
import { BlockNoteView } from '@blocknote/mantine';
import {
  BlockColorsItem,
  type DefaultReactSuggestionItem,
  DragHandleMenu,
  RemoveBlockItem,
  SideMenu,
  SideMenuController,
  type SideMenuProps,
  SuggestionMenuController,
  TableColumnHeaderItem,
  TableRowHeaderItem,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useExtensionState,
} from '@blocknote/react';
import { closeHistory } from '@tiptap/pm/history';
import { type CSSProperties, lazy, type RefObject, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { inlineText } from '../../../../shared/document.ts';
import { sectionOf, webLanguage } from '../../../../shared/playground.ts';
import { api, uploadFile } from '../../api.ts';
import { Icon } from '../../components/Icon.tsx';
import { handleCodeKey } from '../../editor/codeKeys.ts';
import { type ColumnAction, columnActions } from '../../editor/columnOps.ts';
import { applyColumnChange, columnDropCursor, dropBeside, newId } from '../../editor/columns.ts';
import { type ConvertRequest, convertKeys } from '../../editor/convert.ts';
import { canFormat, FormatterUnavailable, formatCode } from '../../editor/formatCode.ts';
import { pasteLinks } from '../../editor/pasteLinks.ts';
import { askAbout, COLUMN_ACTIONS, documentOf, type LpEditor, schema, slashItems } from '../../editor/schema.tsx';
import { copyText } from '../../lib/clipboard.ts';
import { CONVERT_ASK_EVENT, PLAYGROUND_EVENT } from '../../lib/events.ts';
import { useCurrentColorScheme } from '../../lib/theme.ts';
import { type ApplyResult, type PlaygroundFile, playgroundFiles } from '../../playground/files.ts';
import { warmSandbox } from '../../playground/sandboxProcess.ts';
import { ConvertDialog, ConvertItem, ConvertToolbar } from './ConvertControls.tsx';
import { EditorToolbar } from './EditorToolbar.tsx';
import { Lightbox, type LightboxImage } from './Lightbox.tsx';
import { MarkEditor } from './MarkEditor.tsx';
import { PreviewAction } from './PreviewAction.tsx';
import { clearTags, paintTags } from './tagHighlight.ts';
import { useJumpToBlock } from './useJumpToBlock.ts';

// CodeMirror comes with the playground, loaded on first use (and once in the background, for offline use)
const loadPlayground = () => import('../../playground/Playground.tsx');
const Playground = lazy(() => loadPlayground().then((m) => ({ default: m.Playground })));

const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';
const MAX_TAG_SUGGESTIONS = 8;

/** The code or image block under the pointer, cursor or focus, with the place for its action buttons. */
type ActiveBlock = {
  id: string;
  type: 'codeBlock' | 'image';
  top: number;
  right: number;
  width: number;
  height: number;
  /** columns stand side by side here, not below each other (editor.css) */
  sideBySide: boolean;
};

/** "Frage dazu" in the block menu (⋮⋮): asks about any block without turning its text into the question. */
function AskAboutItem() {
  const editor = useBlockNoteEditor(schema);
  const Components = useComponentsContext();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => (state ? editor.getBlock(state.blockId) : undefined),
  });
  if (!block || !Components) return null;
  return (
    <Components.Generic.Menu.Item className="bn-menu-item" onClick={() => askAbout(editor, block.id)}>
      Frage dazu
    </Components.Generic.Menu.Item>
  );
}

/** Columns from the block menu: the same changes as by dragging, for keyboard and touch. */
function ColumnItems() {
  const editor = useBlockNoteEditor(schema);
  const Components = useComponentsContext();
  const id = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.blockId });
  if (!id || !Components) return null;
  const now = columnActions(documentOf(editor), id, newId);
  return (Object.keys(COLUMN_ACTIONS) as ColumnAction[]).map(
    (key) =>
      now[key] && (
        <Components.Generic.Menu.Item
          key={key}
          className="bn-menu-item"
          onClick={() => applyColumnChange(editor, now[key])}
        >
          {COLUMN_ACTIONS[key].label}
        </Components.Generic.Menu.Item>
      ),
  );
}

function BlockMenu() {
  return (
    <DragHandleMenu>
      <ConvertItem />
      <AskAboutItem />
      <ColumnItems />
      <RemoveBlockItem>{de.drag_handle.delete_menuitem}</RemoveBlockItem>
      <BlockColorsItem>{de.drag_handle.colors_menuitem}</BlockColorsItem>
      <TableRowHeaderItem>{de.drag_handle.header_row_menuitem}</TableRowHeaderItem>
      <TableColumnHeaderItem>{de.drag_handle.header_column_menuitem}</TableColumnHeaderItem>
    </DragHandleMenu>
  );
}

// a component of its own (not an inline function): a new function per render would close the open menu
const LpSideMenu = (props: SideMenuProps) => <SideMenu {...props} dragHandleMenu={BlockMenu} />;

/**
 * Width a picture had on the screen it was taken on (pixels divided by the display scaling of this device), so
 * a screenshot from a 150 % display does not come out half again as large. The editor caps it at its width.
 */
async function screenWidth(file: Blob): Promise<number | undefined> {
  if (!('createImageBitmap' in window)) return undefined;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return undefined;
  const width = Math.round(bitmap.width / (window.devicePixelRatio || 1));
  bitmap.close();
  return width;
}

export function DayEditor({
  initial,
  editorRef,
  onChange,
  block,
}: {
  initial: unknown[];
  editorRef: RefObject<LpEditor | null>;
  onChange: (editor: LpEditor) => void;
  block?: string;
}) {
  const colorScheme = useCurrentColorScheme();
  const [notice, setNotice] = useState('');
  // pasted or dropped pictures: BlockNote puts an empty image block first and drops it silently when this fails
  const upload = async (file: File, blockId?: string) => {
    try {
      const url = await uploadFile(file);
      const previewWidth = file.type.startsWith('image/') ? await screenWidth(file) : undefined;
      setNotice('');
      return previewWidth ? { props: { url, previewWidth } } : url;
    } catch (e) {
      setNotice(`Bild nicht eingefügt: ${(e as Error).message}`);
      const ed = editorRef.current;
      const empty = blockId ? ed?.getBlock(blockId) : undefined;
      if (ed && empty?.type === 'image' && !empty.props.url) {
        if (empty.children.length || empty.props.caption) {
          // an empty paragraph BlockNote turned into the picture: it goes back, with what is indented below it
          ed.updateBlock(empty, { type: 'paragraph', props: {}, content: empty.props.caption });
        } else {
          // the cursor leaves the block first: a selection inside a removed block would point nowhere
          const near = ed.getPrevBlock(empty) ?? ed.getNextBlock(empty);
          if (near) ed.setTextCursorPosition(near, 'end');
          ed.removeBlocks([empty]);
        }
      }
      throw e;
    }
  };
  const editor = useCreateBlockNote({
    schema,
    initialContent: initial.length ? (initial as never) : undefined,
    uploadFile: upload,
    // pasted plain text stays as it is: '## Titel' or '1. Januar' must not turn into a heading or a list
    // (screenshots, HTML and VS Code code keep the default handling)
    pasteHandler: ({ defaultPasteHandler }) =>
      defaultPasteHandler({ plainTextAsMarkdown: false, prioritizeMarkdownOverHTML: false }),
    // nor '**fett**' or `code` into marks; a pasted address still becomes a link (its text stays the same)
    // pasteLinks keeps "Frage dazu" pointing at its block when both are cut and pasted elsewhere
    // convertKeys: the keys of "Umwandeln", and nothing a marker holds is lost when BlockNote turns it into text
    _tiptapOptions: { enablePasteRules: ['link'], extensions: [pasteLinks, convertKeys(() => editorRef.current)] },
    // a vertical line where a dragged block would stand beside another (columns.ts)
    dropCursor: columnDropCursor,
    extensions: [syntaxHighlighter],
    domAttributes: { editor: { 'aria-label': 'Mitschrift des Tages' } },
    dictionary: {
      ...de,
      placeholders: {
        ...de.placeholders,
        emptyDocument: 'Einfach losschreiben. Screenshots mit Strg+V, Befehle mit /',
        default: "Text oder '/' für Befehle",
      },
    },
  });
  editorRef.current = editor;
  const wrap = useRef<HTMLDivElement>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [active, setActive] = useState<ActiveBlock | null>(null);
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null);
  const [marking, setMarking] = useState<(LightboxImage & { id: string }) | null>(null);
  const [playground, setPlayground] = useState<{
    from: string;
    title: string;
    files: PlaygroundFile[];
    start: string;
  } | null>(null);
  const [converting, setConverting] = useState<ConvertRequest | null>(null);
  const [copied, setCopied] = useState(false);
  const [formatNote, setFormatNote] = useState('');
  // topics are coloured anew in a pause of typing: on a long day the walk over all text costs a few ms per key
  const paintTimer = useRef(0);

  useEffect(() => {
    api<{ tag: string }[]>('/api/tags')
      .then((list) => setTags(list.map((t) => t.tag)))
      .catch(() => {});
    const timer = window.setTimeout(() => paintTags(wrap.current), 50);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(paintTimer.current);
      clearTags();
    };
  }, []);

  useJumpToBlock(wrap, block);

  useEffect(() => {
    const onAsk = (e: Event) => setConverting((e as CustomEvent<ConvertRequest>).detail);
    window.addEventListener(CONVERT_ASK_EVENT, onAsk);
    return () => window.removeEventListener(CONVERT_ASK_EVENT, onAsk);
  }, []);

  // the playground opens the section of a code block or live preview; it works on a copy of the code
  const openPlayground = useCallback(
    (id: string) => {
      const section = sectionOf(documentOf(editor), id);
      if (!section) return;
      const files = playgroundFiles(section.sources);
      const own = files.find((f) => f.sourceId === id) ?? files.find((f) => f.code.trim()) ?? files[0];
      setPlayground({ from: id, title: section.title, files, start: own.key });
    },
    [editor],
  );
  useEffect(() => {
    const onOpen = (e: Event) => openPlayground((e as CustomEvent<string>).detail);
    window.addEventListener(PLAYGROUND_EVENT, onOpen);
    // fetched once while idle, so the playground also works offline: its code and the loop guard into the service
    // worker's cache, the page for runs into the browser's own (warmSandbox)
    const idle = window.setTimeout(() => {
      warmSandbox();
      void Promise.all([loadPlayground(), import('../../playground/loopGuard.ts')]).catch((err: unknown) => {
        // offline right now: nothing is lost, the first use loads them or says that it cannot
        if (!(err instanceof TypeError)) throw err;
      });
    }, 5000);
    return () => {
      window.removeEventListener(PLAYGROUND_EVENT, onOpen);
      window.clearTimeout(idle);
    };
  }, [openPlayground]);

  // "In die Mitschrift übernehmen": one undo step for all files. A block changed meanwhile (another device, an
  // edit beside the playground) is not overwritten; new files become code blocks after the section's last one.
  const applyPlayground = (chosen: PlaygroundFile[]): ApplyResult => {
    const result: ApplyResult = { applied: [], changedMeanwhile: [], created: {} };
    if (!playground) return result;
    // everything is read first: BlockNote allows no reading inside the transaction that writes
    const updates = chosen.filter((f) => {
      if (!f.sourceId) return false;
      const b = editor.getBlock(f.sourceId);
      // the same text in another language (changed on another device) is changed meanwhile, too
      const same =
        b?.type === 'codeBlock' &&
        webLanguage(b.props.language) === f.language &&
        inlineText(b.content as never) === f.original;
      (same ? result.applied : result.changedMeanwhile).push(f.key);
      return same;
    });
    const fresh = chosen.filter((f) => !f.sourceId);
    const last = sectionOf(documentOf(editor), playground.from)?.sources.at(-1)?.id;
    const anchor = last ?? (editor.getBlock(playground.from) ? playground.from : undefined);
    if (!anchor) fresh.length = 0;
    if (!updates.length && !fresh.length) return result;
    editor.transact((tr) => closeHistory(tr));
    const made = editor.transact(() => {
      for (const f of updates) editor.updateBlock(f.sourceId as string, { content: f.code });
      return fresh.length
        ? editor.insertBlocks(
            fresh.map((f) => ({ type: 'codeBlock' as const, props: { language: f.language }, content: f.code })),
            anchor as string,
            last ? 'after' : 'before',
          )
        : [];
    });
    editor.transact((tr) => closeHistory(tr));
    fresh.forEach((f, i) => {
      result.applied.push(f.key);
      if (made[i]) result.created[f.key] = made[i].id;
    });
    return result;
  };

  // one action button for the block in use: copy code, enlarge image (works with mouse, touch and keyboard)
  const activeEl = useRef<Element | null>(null);
  const activeId = useRef<string | null>(null);
  // the buttons follow their block when the window is resized, the phone turned or the block put into a column
  const resized = useRef<ResizeObserver | null>(null);
  // while the menu of a button is open, the buttons stay where they are
  const menuOpen = useRef(false);
  const track = useCallback((target: Element | null) => {
    if (menuOpen.current) return;
    const el = target?.closest('[data-content-type="codeBlock"], [data-content-type="image"]');
    const outer = el?.closest('[data-id]');
    const id = outer?.getAttribute('data-id');
    if (!el || !id || !wrap.current) return;
    if (activeEl.current !== el) {
      activeEl.current = el;
      resized.current?.disconnect();
      resized.current?.observe(el);
    }
    const box = el.getBoundingClientRect();
    const base = wrap.current.getBoundingClientRect();
    setActive({
      id,
      type: el.getAttribute('data-content-type') as ActiveBlock['type'],
      top: box.top - base.top + 6,
      right: base.right - box.right + 6,
      width: box.width - 12,
      height: box.height - 12,
      sideBySide: getComputedStyle(wrap.current).getPropertyValue('--lp-columns-stack') === '',
    });
    // a note belongs to its block: kept while the same block is edited, dropped on another one
    if (activeId.current !== id) {
      setCopied(false);
      setFormatNote('');
    }
    activeId.current = id;
  }, []);
  const trackBlock = useCallback(
    (id: string) => track(wrap.current?.querySelector(`[data-id="${CSS.escape(id)}"] [data-content-type]`) ?? null),
    [track],
  );
  useEffect(() => {
    return editor.onSelectionChange(() => {
      const current = editor.getTextCursorPosition().block;
      if (current.type === 'codeBlock') trackBlock(current.id);
    });
  }, [editor, trackBlock]);
  useEffect(() => {
    const observer = new ResizeObserver(() => activeEl.current?.isConnected && track(activeEl.current));
    resized.current = observer;
    return () => observer.disconnect();
  }, [track]);

  const imageOf = (id: string) =>
    wrap.current?.querySelector<HTMLImageElement>(`[data-id="${CSS.escape(id)}"] img`) ?? null;
  const pictureOf = (img: HTMLImageElement) => {
    const id = img.closest('[data-id]')?.getAttribute('data-id') ?? '';
    const b = editor.getBlock(id);
    return { id, src: img.src, alt: img.alt, marks: b?.type === 'image' ? String(b.props.annotations) : '' };
  };
  const enlarge = (img: HTMLImageElement | null) => img && setLightbox(pictureOf(img));
  const mark = (id: string) => {
    const img = imageOf(id);
    if (img?.src) setMarking(pictureOf(img));
  };
  // one update of the block: Strg+Z in the editor takes back the whole marking session
  const marked = (value: string) => {
    if (marking && value !== marking.marks && editor.getBlock(marking.id))
      editor.updateBlock(marking.id, { props: { annotations: value } });
    setMarking(null);
  };

  // one step through the widths a picture is mostly wanted at: as on screen, half the line, the whole line
  const cycleWidth = (id: string) => {
    const img = imageOf(id);
    const b = editor.getBlock(id);
    const line = img?.closest('.bn-block-content')?.clientWidth;
    if (!img || !line || b?.type !== 'image') return;
    const original = Math.min(line, Math.round(img.naturalWidth / (window.devicePixelRatio || 1)));
    const steps = [
      { label: 'Wie auf dem Bildschirm', width: original },
      { label: 'Halbe Breite', width: Math.round(line / 2) },
      { label: 'Ganze Breite', width: line },
    ].filter((step, i, all) => all.findIndex((o) => Math.abs(o.width - step.width) < 8) === i);
    const now = Math.min(line, Number(b.props.previewWidth) || line);
    const at = steps.findIndex((step) => Math.abs(step.width - now) < 8);
    const next = steps[(at + 1) % steps.length];
    editor.updateBlock(id, { props: { previewWidth: next.width } });
    setFormatNote(next.label);
  };

  const runBlockAction = async (target: ActiveBlock) => {
    if (target.type === 'image') return enlarge(imageOf(target.id));
    const b = editor.getBlock(target.id);
    setCopied(await copyText(b ? inlineText(b.content as never) : ''));
  };

  // only on request, and only the whole block at once, so Strg+Z takes it back in one step
  const formatBlock = async (id: string) => {
    const b = editor.getBlock(id);
    if (b?.type !== 'codeBlock') return;
    const code = inlineText(b.content as never);
    const language = String(b.props.language);
    try {
      const formatted = await formatCode(code, language);
      if (formatted === code) return setFormatNote('Schon formatiert');
      // the block may have changed while Prettier loaded (text, type or language); then nothing is replaced
      const now = editor.getBlock(id);
      if (
        now?.type !== 'codeBlock' ||
        String(now.props.language) !== language ||
        inlineText(now.content as never) !== code
      )
        return;
      // its own undo step: what was typed just before or after is not taken back with it
      editor.transact((tr) => closeHistory(tr));
      editor.updateBlock(id, { content: formatted });
      editor.transact((tr) => closeHistory(tr));
      setFormatNote('Formatiert, Strg+Z macht es rückgängig');
    } catch (e) {
      setFormatNote(
        e instanceof FormatterUnavailable
          ? 'Nicht formatiert: das Formatieren braucht beim ersten Mal eine Verbindung, nichts wurde geändert'
          : 'Nicht formatiert: der Code enthält einen Fehler, nichts wurde geändert',
      );
    }
  };

  const pickImage = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_TYPES;
    input.multiple = true;
    input.onchange = async () => {
      let after: string = editor.getTextCursorPosition().block.id;
      for (const file of Array.from(input.files ?? [])) {
        // a failed file is named in the notice; the others are still inserted
        const done = await upload(file).catch(() => null);
        if (!done) continue;
        const props = typeof done === 'string' ? { url: done } : done.props;
        const [inserted] = editor.insertBlocks(
          [{ type: 'image', props: { ...props, name: file.name } }],
          after,
          'after',
        );
        after = inserted.id;
      }
    };
    input.click();
  };

  const tagItems = async (typed: string): Promise<DefaultReactSuggestionItem[]> => {
    const query = typed.toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '');
    // only suggest what the user has not fully typed yet, so Enter after "#css" still starts a new line
    return tags
      .filter((t) => t.includes(query) && t !== query)
      .slice(0, MAX_TAG_SUGGESTIONS)
      .map((t) => ({ title: `#${t}`, onItemClick: () => editor.insertInlineContent(`#${t} `) }));
  };

  const activeBlock = active ? editor.getBlock(active.id) : undefined;
  const actionLabel = active?.type === 'image' ? 'Groß anzeigen' : copied ? 'Kopiert' : 'Kopieren';
  const isWebCode = activeBlock?.type === 'codeBlock' && webLanguage(activeBlock.props.language) !== null;

  return (
    <section className="lp-editorcard" aria-label="Mitschrift">
      <EditorToolbar editor={editor} onImage={pickImage} />
      {notice && (
        <div className="lp-banner lp-editorcard__notice" data-tone="warn" role="alert">
          <span>{notice}</span>
          <button
            type="button"
            className="lp-iconbtn lp-iconbtn--sm"
            onClick={() => setNotice('')}
            aria-label="Hinweis schließen"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      )}
      {/* pointer and focus events only track which block the action button belongs to; editing is BlockNote's */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: see above */}
      <div
        className="lp-editor"
        ref={wrap}
        onPointerOver={(e) => track(e.target as Element)}
        onPointerDown={(e) => track(e.target as Element)}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'mouse' || menuOpen.current) return;
          activeEl.current = null;
          resized.current?.disconnect();
          setActive(null);
        }}
        onLoadCapture={() => activeEl.current && track(activeEl.current)}
        onFocus={(e) => track(e.target as Element)}
        onKeyDownCapture={(e) => handleCodeKey(editor, e, (id) => void formatBlock(id))}
        // before ProseMirror: a block dropped on the left or right edge of another stands beside it
        onDropCapture={(e) => dropBeside(editor, e.nativeEvent)}
        onDoubleClick={(e) =>
          enlarge((e.target as Element).closest<HTMLImageElement>('[data-content-type="image"] img'))
        }
      >
        <BlockNoteView
          editor={editor}
          theme={colorScheme}
          slashMenu={false}
          sideMenu={false}
          formattingToolbar={false}
          onChange={() => {
            onChange(editor);
            window.clearTimeout(paintTimer.current);
            paintTimer.current = window.setTimeout(() => paintTags(wrap.current), 150);
          }}
        >
          <SuggestionMenuController
            triggerCharacter="/"
            getItems={async (q) => filterSuggestionItems(slashItems(editor), q)}
          />
          <SuggestionMenuController triggerCharacter="#" getItems={tagItems} />
          <SideMenuController sideMenu={LpSideMenu} />
          <ConvertToolbar />
          {active && (
            // follows the active block; the only position that cannot live in the stylesheet
            <div
              className="lp-blockactions"
              data-web={isWebCode || undefined}
              style={
                {
                  top: active.top,
                  right: active.right,
                  '--lp-block-w': `${active.width}px`,
                  '--lp-block-h': `${active.height}px`,
                } as CSSProperties
              }
            >
              {formatNote && (
                <span className="lp-blockactions__note" role="status">
                  {formatNote}
                </span>
              )}
              {activeBlock?.type === 'image' && activeBlock.props.url && (
                <>
                  <button
                    type="button"
                    className="lp-blockaction"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => cycleWidth(active.id)}
                    title="Wie auf dem Bildschirm, halbe oder ganze Breite"
                  >
                    <Icon name="width" size={16} />
                    <span className="lp-blockaction__label">Breite</span>
                  </button>
                  <button
                    type="button"
                    className="lp-blockaction"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => mark(active.id)}
                  >
                    <Icon name="pen" size={16} />
                    <span className="lp-blockaction__label">Markieren</span>
                  </button>
                </>
              )}
              {isWebCode && (
                <PreviewAction
                  id={active.id}
                  sideBySide={active.sideBySide}
                  onMenu={(open) => {
                    menuOpen.current = open;
                    if (!open) trackBlock(active.id);
                  }}
                />
              )}
              {isWebCode && (
                <button
                  type="button"
                  className="lp-blockaction"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => openPlayground(active.id)}
                  title="In der Spielwiese ausprobieren, ohne die Mitschrift zu ändern"
                >
                  <Icon name="flask" size={16} />
                  <span className="lp-blockaction__label">Ausprobieren</span>
                </button>
              )}
              {activeBlock?.type === 'codeBlock' && canFormat(activeBlock.props.language) && (
                <button
                  type="button"
                  className="lp-blockaction"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void formatBlock(active.id)}
                >
                  <Icon name="format" size={16} />
                  <span className="lp-blockaction__label" data-quiet={isWebCode || undefined}>
                    Formatieren
                  </span>
                </button>
              )}
              <button
                type="button"
                className="lp-blockaction"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void runBlockAction(active)}
                aria-label={actionLabel === 'Kopieren' ? 'Code kopieren' : undefined}
              >
                <Icon name={active.type === 'image' ? 'expand' : copied ? 'check' : 'copy'} size={16} />
                <span className="lp-blockaction__label" data-quiet={isWebCode || undefined}>
                  {actionLabel}
                </span>
              </button>
            </div>
          )}
        </BlockNoteView>
      </div>
      {lightbox && <Lightbox {...lightbox} onClose={() => setLightbox(null)} />}
      {playground && (
        <Suspense fallback={null}>
          <Playground
            title={playground.title}
            files={playground.files}
            start={playground.start}
            onApply={applyPlayground}
            onClose={() => {
              const back = playground.from;
              setPlayground(null);
              // a live preview has no text to put the cursor in; then the editor keeps its own
              if (editor.getBlock(back)?.type === 'codeBlock') editor.setTextCursorPosition(back, 'start');
              editor.focus();
            }}
          />
        </Suspense>
      )}
      {converting && (
        <ConvertDialog
          request={converting}
          onClose={() => {
            setConverting(null);
            editor.focus();
          }}
        />
      )}
      {marking && <MarkEditor src={marking.src} alt={marking.alt} value={marking.marks} onDone={marked} />}
    </section>
  );
}
