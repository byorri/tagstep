import {
  BlockNoteSchema,
  createBlockSpec,
  createCodeBlockSpec,
  createImageBlockConfig,
  defaultBlockSpecs,
  defaultProps,
  imageParse,
  imageRender,
  imageToExternalHTML,
  insertOrUpdateBlockForSlashMenu,
} from '@blocknote/core';
import {
  createReactBlockSpec,
  type DefaultReactSuggestionItem,
  getDefaultReactSlashMenuItems,
  useEditorChange,
} from '@blocknote/react';
import { useState } from 'react';
import {
  aboutBlock,
  type Block,
  blockExcerpt,
  CALLOUT_KINDS,
  CALLOUT_LABELS,
  type CalloutKind,
} from '../../../shared/document.ts';
import { webLanguage } from '../../../shared/playground.ts';
import { Icon, KindIcon } from '../components/Icon.tsx';
import { marksElement } from '../components/Marks.tsx';
import { StableLabel } from '../components/StableLabel.tsx';
import { localToday, nextLessonDay } from '../lib/dates.ts';
import { daysOff } from '../lib/daysOff.ts';
import { entryKindLabel } from '../lib/labels.ts';
import { flashBlock } from '../views/day/useJumpToBlock.ts';
import { addColumn, besideAbove, type ColumnAction, columnActions } from './columnOps.ts';
import { applyColumnChange, column, columnList, newId } from './columns.ts';
import { documentOf } from './documentOf.ts';
import { codeBlockLanguageOptions, offerLanguage, preferredLanguage } from './languages.ts';
import { createCodePreview } from './previewBlock.tsx';

const QUESTION_LABELS = [entryKindLabel('frage', 'offen'), entryKindLabel('frage', 'geklaert')];
const QUESTION_ACTIONS = ['Als geklärt markieren', 'Wieder öffnen'];

export { documentOf };

/** Order in the slash menu: the most used first. */
const SLASH_ORDER: CalloutKind[] = ['merksatz', 'frage', 'fehler', 'tipp', 'erklaerung', 'korrektur'];

export const KIND_HINT: Record<CalloutKind, string> = {
  merksatz: 'Wichtig zum Wiederholen',
  frage: 'Noch nicht verstanden',
  fehler: 'Fehler, Ursache und Lösung',
  tipp: 'Abkürzung, Trick, Shortcut',
  erklaerung: 'Erklärung aus Video, Dozent, Doku oder KI',
  korrektur: 'Fachliche Korrektur zu einer Notiz',
};

export const createCallout = createReactBlockSpec(
  {
    type: 'callout',
    propSchema: {
      textColor: defaultProps.textColor,
      kind: { default: 'merksatz', values: CALLOUT_KINDS },
      status: { default: 'offen', values: ['offen', 'geklaert'] },
      source: { default: '' },
      wiedervorlage: { default: '' }, // frage: date to bring it up in class, '' for none
      about: { default: '' }, // frage: id of the block it was asked about ("Frage dazu"), '' for none
    },
    content: 'inline',
  },
  {
    render: (props) => {
      const kind = props.block.props.kind as CalloutKind;
      const isQuestion = kind === 'frage';
      const done = props.block.props.status === 'geklaert';
      const hasSource = kind === 'erklaerung' || kind === 'korrektur';
      return (
        <div className={`lp-callout${done ? ' is-done' : ''}`} data-kind={kind}>
          <div className="lp-callout__head" contentEditable={false}>
            <span className="lp-callout__label">
              <KindIcon kind={kind} />
              {isQuestion ? (
                <StableLabel text={entryKindLabel(kind, props.block.props.status)} options={QUESTION_LABELS} />
              ) : (
                entryKindLabel(kind, props.block.props.status)
              )}
            </span>
            {isQuestion && (
              <button
                type="button"
                className="lp-callout__btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  props.editor.updateBlock(props.block, { props: { status: done ? 'offen' : 'geklaert' } })
                }
              >
                <StableLabel text={done ? 'Wieder öffnen' : 'Als geklärt markieren'} options={QUESTION_ACTIONS} />
              </button>
            )}
            {isQuestion && props.block.children.length === 0 && (
              <button
                type="button"
                className="lp-callout__btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => addAnswer(props.editor as never, props.block.id)}
              >
                Antwort notieren
              </button>
            )}
            {isQuestion && !done && (
              <label className="lp-callout__source lp-callout__due">
                <span>Nachfragen am</span>
                <input
                  type="date"
                  name="wiedervorlage"
                  value={props.block.props.wiedervorlage}
                  onKeyDown={(e) => e.stopPropagation()}
                  onChange={(e) => props.editor.updateBlock(props.block, { props: { wiedervorlage: e.target.value } })}
                />
              </label>
            )}
            {hasSource && (
              <label className="lp-callout__source">
                <span>Quelle</span>
                <input
                  name="quelle"
                  defaultValue={props.block.props.source}
                  placeholder={kind === 'korrektur' ? 'z. B. MDN, Claude' : 'z. B. Video 3.4, Dozent, ChatGPT'}
                  onKeyDown={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    if (e.target.value !== props.block.props.source)
                      props.editor.updateBlock(props.block, { props: { source: e.target.value.slice(0, 120) } });
                  }}
                />
              </label>
            )}
          </div>
          {isQuestion && props.block.props.about && (
            <AboutRef editor={props.editor as never} questionId={props.block.id} />
          )}
          <div className="lp-callout__body" ref={props.contentRef} />
        </div>
      );
    },
  },
);

/**
 * "zu: …" in a question that no longer stands right below the block it was asked about (moved, or the notes
 * were rearranged); it jumps to that block. Right below it, the position says enough.
 */
function AboutRef({ editor, questionId }: { editor: LpEditor; questionId: string }) {
  const find = () => aboutBlock(documentOf(editor), questionId);
  const [about, setAbout] = useState(find);
  useEditorChange(() => setAbout(find()), editor);
  if (!about || about.adjacent) return null;
  const id = about.block.id;
  return (
    <button
      type="button"
      className="lp-callout__about"
      contentEditable={false}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => flashBlock(e.currentTarget.closest('.bn-editor'), id)}
      title="Zum Block springen, auf den sich die Frage bezieht"
    >
      zu: {blockExcerpt(about.block) || '(leerer Block)'}
    </button>
  );
}

const codeBlock = createCodeBlockSpec(codeBlockLanguageOptions);
const drawCodeBlock = codeBlock.implementation.render;
if (!drawCodeBlock) throw new Error('BlockNote: code block without render()');
// the picker of a block must list the block's own language, also one that is switched off in the settings
codeBlock.implementation.render = function (block, editor) {
  offerLanguage(String(block.props.language));
  const out = drawCodeBlock.call(this, block, editor);
  // BlockNote's picker has no name: a screen reader would announce only "Auswahl", the browser flags the field
  const picker = out.dom.querySelector('select');
  picker?.setAttribute('aria-label', 'Sprache des Codeblocks');
  picker?.setAttribute('name', 'sprache');
  return out;
};

// BlockNote's image block with one more prop: the markings drawn over the picture (JSON, see shared/annotations.ts)
const image = createBlockSpec(
  () => {
    const config = createImageBlockConfig({});
    return { ...config, propSchema: { ...config.propSchema, annotations: { default: '' } } };
  },
  () => ({
    meta: { fileBlockAccept: ['image/*'] },
    parse: imageParse(),
    render: (block, editor) => {
      const out = imageRender()(block as never, editor as never);
      const marks = marksElement(block.props.annotations);
      if (marks) out.dom.querySelector('.bn-visual-media-wrapper')?.append(marks);
      return out;
    },
    toExternalHTML: imageToExternalHTML() as never,
    runsBefore: ['file'],
  }),
)();

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    image,
    codeBlock,
    columnList,
    column,
    callout: createCallout(),
    codePreview: createCodePreview(),
  },
});

export type LpEditor = typeof schema.BlockNoteEditor;

/** A new question comes up again on the next lesson day; the date can be changed or cleared in the block. */
const markerProps = (kind: CalloutKind) =>
  kind === 'frage' ? { kind, wiedervorlage: nextLessonDay(localToday(), daysOff()) } : { kind };

/** A new question right below a block (text, picture or code); it keeps the block's id, so the link survives moving either. */
export function askAbout(editor: LpEditor, id: string) {
  const [b] = editor.insertBlocks([{ type: 'callout', props: { ...markerProps('frage'), about: id } }], id, 'after');
  editor.setTextCursorPosition(b, 'end');
  editor.focus();
}

/** The answer goes inside the question (indented): that makes it a review card, and it is written only once. */
export function addAnswer(editor: LpEditor, id: string) {
  const q = editor.getBlock(id);
  if (!q) return;
  const updated = editor.updateBlock(q, { children: [...q.children, { type: 'paragraph' }] });
  const answer = updated.children[updated.children.length - 1];
  if (answer) editor.setTextCursorPosition(answer, 'start');
  editor.focus();
}

/** Turn the current block into a marker, or insert one below if the current block has content of another kind. */
export function insertMarker(editor: LpEditor, kind: CalloutKind) {
  const cur = editor.getTextCursorPosition().block;
  if (cur.type === 'paragraph' || cur.type === 'callout') {
    const already = cur.type === 'callout' && cur.props.kind === kind;
    if (!already) editor.updateBlock(cur, { type: 'callout', props: markerProps(kind) });
    editor.setTextCursorPosition(cur, 'end');
  } else {
    const [b] = editor.insertBlocks([{ type: 'callout', props: markerProps(kind) }], cur, 'after');
    editor.setTextCursorPosition(b, 'end');
  }
  editor.focus();
}

export function insertBlockOfType(editor: LpEditor, type: 'codeBlock' | 'table' | 'heading' | 'bulletListItem') {
  const cur = editor.getTextCursorPosition().block;
  const empty = Array.isArray(cur.content) && cur.content.length === 0 && cur.type === 'paragraph';
  const block =
    type === 'table'
      ? {
          type: 'table' as const,
          content: { type: 'tableContent' as const, rows: [{ cells: ['', '', ''] }, { cells: ['', '', ''] }] },
        }
      : type === 'heading'
        ? { type: 'heading' as const, props: { level: 2 as const } }
        : type === 'codeBlock'
          ? { type, props: { language: preferredLanguage() } }
          : { type };
  if (empty) {
    editor.updateBlock(cur, block as never);
    editor.setTextCursorPosition(cur, 'end');
  } else {
    const [b] = editor.insertBlocks([block as never], cur, 'after');
    editor.setTextCursorPosition(b, 'end');
  }
  editor.focus();
}

/** Outside columns: this block left, an empty column right. Inside: one more column right of this one (up to 4). */
export function addColumns(editor: LpEditor) {
  const cur = editor.getTextCursorPosition().block;
  applyColumnChange(editor, addColumn(editor.document as Block[], cur.id, newId));
}

export const COLUMN_ACTIONS: Record<ColumnAction, { label: string; hint: string; aliases: string[] }> = {
  beside: {
    label: 'Neben den Block darüber',
    hint: 'Dieser Block als Spalte rechts neben den Block darüber',
    aliases: ['neben', 'daneben', 'spalte'],
  },
  takeOut: {
    label: 'Aus den Spalten lösen',
    hint: 'Dieser Block steht wieder unter den Spalten',
    aliases: ['lösen', 'heraus', 'spalte'],
  },
  dissolve: {
    label: 'Spalten auflösen',
    hint: 'Alle Spalten stehen wieder untereinander',
    aliases: ['auflösen', 'untereinander', 'spalten'],
  },
};

/** The column actions for the block with the cursor, as slash items: the keyboard way to the block menu's. */
function columnSlashItems(editor: LpEditor): DefaultReactSuggestionItem[] {
  const id = editor.getTextCursorPosition().block.id;
  const now = columnActions(documentOf(editor), id, newId);
  return (Object.keys(COLUMN_ACTIONS) as ColumnAction[])
    .filter((key) => now[key])
    .map((key) => ({
      title: COLUMN_ACTIONS[key].label,
      subtext: COLUMN_ACTIONS[key].hint,
      aliases: COLUMN_ACTIONS[key].aliases,
      group: 'Aufbau',
      icon: <Icon name="columns" size={18} />,
      // worked out again: the typed '/…' is gone by now
      onItemClick: () => applyColumnChange(editor, columnActions(documentOf(editor), id, newId)[key]),
    }));
}

export function slashItems(editor: LpEditor): DefaultReactSuggestionItem[] {
  const markers: DefaultReactSuggestionItem[] = SLASH_ORDER.map((kind) => ({
    title: CALLOUT_LABELS[kind],
    subtext: KIND_HINT[kind],
    aliases: [
      kind,
      kind.slice(0, 4),
      ...(kind === 'frage' ? ['?', 'question'] : []),
      ...(kind === 'merksatz' ? ['merk', 'merke', 'wichtig'] : []),
    ],
    group: 'Markierungen',
    icon: (
      <span className="lp-kindicon" data-kind={kind}>
        <KindIcon kind={kind} size={18} />
      </span>
    ),
    onItemClick: () => {
      insertOrUpdateBlockForSlashMenu(editor, { type: 'callout', props: markerProps(kind) });
    },
  }));
  const defaults = getDefaultReactSlashMenuItems(editor).map((item) =>
    'key' in item && item.key === 'code_block'
      ? {
          ...item,
          onItemClick: () =>
            insertOrUpdateBlockForSlashMenu(editor, { type: 'codeBlock', props: { language: preferredLanguage() } }),
        }
      : item,
  );
  const columns: DefaultReactSuggestionItem = {
    title: 'Spalten',
    subtext: 'Dieser Block links, rechts Platz für Bild, Merksatz oder Code; in Spalten eine weitere',
    aliases: ['spalte', 'columns', 'nebeneinander', 'zwei spalten'],
    group: 'Aufbau',
    icon: <Icon name="columns" size={18} />,
    onItemClick: () => addColumns(editor),
  };
  return [...markers, ...defaults, ...previewItems(editor, defaults), columns, ...columnSlashItems(editor)];
}

/**
 * The live preview (ADR 0006), next to BlockNote's code block in the menu; "daneben" right after a code block puts
 * it in a column beside that block, the way to see CSS and its result side by side.
 */
function previewItems(editor: LpEditor, defaults: DefaultReactSuggestionItem[]): DefaultReactSuggestionItem[] {
  const code = defaults.find((item) => 'key' in item && item.key === 'code_block');
  const base = {
    group: code?.group,
    icon: <Icon name="preview" size={18} />,
    aliases: ['vorschau', 'preview', 'live', 'ergebnis'],
  };
  const here = editor.getTextCursorPosition();
  const above = here.prevBlock;
  const afterCode = above?.type === 'codeBlock' && webLanguage(above.props.language) !== null;
  const items: DefaultReactSuggestionItem[] = [
    {
      ...base,
      title: 'Live-Vorschau',
      subtext: 'Zeigt das Ergebnis von HTML, CSS und JavaScript aus diesem Abschnitt',
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, { type: 'codePreview' });
      },
    },
  ];
  if (afterCode)
    items.push({
      ...base,
      title: 'Live-Vorschau daneben',
      subtext: 'Die Vorschau als Spalte rechts neben dem Code darüber',
      aliases: [...base.aliases, 'daneben', 'spalte'],
      onItemClick: () => {
        const b = insertOrUpdateBlockForSlashMenu(editor, { type: 'codePreview' });
        applyColumnChange(editor, besideAbove(documentOf(editor), b.id, newId));
      },
    });
  return items;
}
