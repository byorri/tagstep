// "Umwandeln" as changes to the document JSON (ADR 0021): which blocks become what, which block is cut around a marked
// passage, and what the new type cannot hold. Pure code, tested without a browser (tests/convertOps.test.ts);
// convert.ts applies a plan in one transaction, so Strg+Z takes the whole conversion back.
import { isIsoDate } from '../../../shared/calendar.ts';
import { aboutBlock, type Block, blockExcerpt, type Inline, inlineText } from '../../../shared/document.ts';

export type ConvertTo = { type: string; props?: Record<string, unknown> };

/** What is marked: whole blocks in document order, or a passage inside a single block (offsets into its text). */
export type Picked = { ids: string[]; part?: { from: number; to: number } };

export type ConvertEnv = {
  newId: () => string;
  /** language of a new code block */
  language: string;
  languageName: (language: string) => string;
  today: string;
  /** the date a new question gets on its own */
  nextDue: string;
};

export type Plan = {
  /** blocks next to each other and what takes their place; done first, outer blocks before inner ones */
  replace: { ids: string[]; with: Block[] }[];
  /** blocks that stay where they are and keep their id; `content` only where the text itself changes */
  update: { id: string; type: string; props: Record<string, unknown>; content?: Inline[] }[];
  /** what the new type cannot hold, in words for the learner; empty when nothing is lost */
  losses: string[];
  /** sources that stay as text, because only markers have a field for them */
  sources: string[];
  /** the blocks that hold the result, first to last */
  result: string[];
};

const text = (t: string): Inline => ({ type: 'text', text: t, styles: {} });
const inlineOf = (b: Block) => (Array.isArray(b.content) ? b.content : null);
const isBlank = (b: Block) => !inlineText(inlineOf(b) ?? []).trim();

/** only running text is cut around a passage: a heading or a marker is one thought and changes as a whole */
const CUTTABLE = new Set(['paragraph', 'bulletListItem', 'numberedListItem', 'checkListItem', 'quote']);

/** the block already is what it should become */
export function isAlready(b: Block, to: ConvertTo): boolean {
  if (b.type !== to.type) return false;
  if (to.type === 'callout') return b.props?.kind === to.props?.kind;
  if (to.type === 'heading') return to.props?.level === undefined || b.props?.level === to.props.level;
  return true;
}

// ---------- colours and alignment of a whole block: which type holds which ----------

const LOOK: { prop: string; none: string; name: string }[] = [
  { prop: 'textColor', none: 'default', name: 'Schriftfarbe des Blocks' },
  { prop: 'backgroundColor', none: 'default', name: 'Hintergrundfarbe des Blocks' },
  { prop: 'textAlignment', none: 'left', name: 'Ausrichtung des Textes' },
];
const HOLDS: Record<string, string[]> = {
  codeBlock: [],
  callout: ['textColor'],
  quote: ['textColor', 'backgroundColor'],
};
const holds = (type: string, prop: string) => HOLDS[type]?.includes(prop) ?? true;
const lookOf = (b: Block) => LOOK.filter(({ prop, none }) => b.props?.[prop] && b.props[prop] !== none);

function propsFor(b: Block, to: ConvertTo, env: ConvertEnv): Record<string, unknown> {
  const props = { ...to.props };
  if (to.type === 'heading') props.level ??= 2;
  if (to.type === 'codeBlock') props.language = env.language;
  if (to.type === 'callout' && props.kind === 'frage') {
    // a question that was another marker for a while keeps a date that is still ahead
    const kept = b.type === 'callout' ? b.props?.wiedervorlage : '';
    props.wiedervorlage = isIsoDate(kept) && kept >= env.today ? kept : env.nextDue;
  }
  return props;
}

// ---------- text ----------

const lengthOf = (c: Inline[]) => inlineText(c).length;

/** the formatted text between two offsets */
export function cut(content: Inline[], from: number, to: number): Inline[] {
  let at = 0;
  const out: Inline[] = [];
  for (const c of content) {
    const length = lengthOf([c]);
    const a = Math.max(from - at, 0);
    const b = Math.min(to - at, length);
    if (b > a)
      out.push(c.type === 'link' ? { ...c, content: cut(c.content ?? [], a, b) } : { ...c, text: c.text?.slice(a, b) });
    at += length;
  }
  return out;
}

/** the text of a code block: line breaks stay, a link keeps its address behind its words */
export function codeText(content: Inline[]): string {
  return content
    .map((c) => {
      if (c.type !== 'link') return c.text ?? '';
      const words = inlineText(c.content);
      return !c.href || c.href === words ? words : `${words} (${c.href})`;
    })
    .join('');
}

const sourceOf = (b: Block) => (b.type === 'callout' ? String(b.props?.source ?? '').trim() : '');

/** The content after the change, or undefined when it stays as it is. */
function contentFor(b: Block, to: ConvertTo): Inline[] | undefined {
  const content = inlineOf(b) ?? [];
  const source = to.type === 'callout' ? '' : sourceOf(b);
  const said = source ? `${lengthOf(content) ? ' ' : ''}(Quelle: ${source})` : '';
  if (to.type === 'codeBlock') return b.type === 'codeBlock' ? undefined : [text(codeText(content) + said)];
  return said ? [...content, text(said)] : undefined;
}

// ---------- what would be lost ----------

const STYLE_NAMES: Record<string, string> = {
  bold: 'Fett',
  italic: 'Kursiv',
  underline: 'Unterstrichen',
  strike: 'Durchgestrichen',
  textColor: 'Farben im Text',
  backgroundColor: 'Farben im Text',
};
const date = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

function stylesIn(content: Inline[]): string[] {
  return content.flatMap((c) =>
    c.type === 'link'
      ? stylesIn(c.content ?? [])
      : Object.entries(c.styles ?? {}).flatMap(([name, on]) => (on && STYLE_NAMES[name] ? [STYLE_NAMES[name]] : [])),
  );
}

/** What `b` holds that `to` cannot: named before anything is changed. A source is no loss, it stays as text. */
export function lossesOf(doc: Block[], b: Block, to: ConvertTo, env: ConvertEnv, part?: Inline[]): string[] {
  const out = lookOf(b)
    .filter(({ prop }) => !holds(to.type, prop))
    .map(({ name }) => name);
  if (to.type === 'codeBlock') out.push(...stylesIn(part ?? inlineOf(b) ?? []));
  // a passage cut out leaves the block itself, with all it holds, as it was
  if (part) return [...new Set(out)];
  if (b.type === 'callout' && to.type !== 'callout') {
    const due = b.props?.wiedervorlage;
    // the date a new question gets on its own is no loss: asking again gives the same one
    if (isIsoDate(due) && due !== env.nextDue) out.push(`Termin zum Nachfragen am ${date(due)}`);
    if (b.props?.status === 'geklaert') out.push('Status „geklärt“');
    const about = aboutBlock(doc, b.id);
    if (about) out.push(`Bezug auf „${blockExcerpt(about.block, 40) || 'einen leeren Block'}“`);
  }
  if (b.type === 'checkListItem' && b.props?.checked === true) out.push('Haken der Checkliste');
  if (b.type === 'numberedListItem' && Number(b.props?.start ?? 1) !== 1) out.push(`Startzahl ${b.props?.start}`);
  const language = b.type === 'codeBlock' ? String(b.props?.language ?? '') : '';
  if (language && language !== env.language && language !== 'text')
    out.push(`Sprache des Codeblocks (${env.languageName(language)})`);
  return [...new Set(out)];
}

/** "Hintergrundfarbe (3 Blöcke)": each loss once, however many blocks have it */
function counted(all: string[]): string[] {
  const count = new Map<string, number>();
  for (const l of all) count.set(l, (count.get(l) ?? 0) + 1);
  return [...count].map(([l, n]) => (n > 1 ? `${l} (${n} Blöcke)` : l));
}

// ---------- the plan ----------

function flat(doc: Block[]): Block[] {
  return doc.flatMap((b) => [b, ...flat(b.children ?? [])]);
}

/** The passage becomes a block of its own; what stands before and after it stays, the first rest keeps the id. */
function cutOut(b: Block, part: { from: number; to: number }, to: ConvertTo, env: ConvertEnv) {
  const content = inlineOf(b) ?? [];
  const all = inlineText(content);
  let { from, to: end } = part;
  while (from < end && /\s/.test(all[from])) from++;
  while (end > from && /\s/.test(all[end - 1])) end--;
  if (from === end) return null;
  const before = cut(content, 0, all.slice(0, from).trimEnd().length);
  const after = cut(content, all.length - all.slice(end).trimStart().length, all.length);
  if (!before.length && !after.length) return null;
  const passage = cut(content, from, end);
  // the second rest goes on like the first, but does not start a list's numbers again
  const { start: _start, ...props } = b.props ?? {};
  const look = Object.fromEntries(
    lookOf(b).flatMap(({ prop }) => (holds(to.type, prop) ? [[prop, b.props?.[prop]]] : [])),
  );
  const made: Block = {
    id: env.newId(),
    type: to.type,
    props: { ...look, ...propsFor({ ...b, type: 'paragraph' }, to, env) },
    content: to.type === 'codeBlock' ? [text(codeText(passage))] : passage,
    children: [],
  };
  const parts: Block[] = [];
  if (before.length) parts.push({ ...b, content: before, children: [] });
  parts.push(made);
  if (after.length)
    parts.push(
      before.length
        ? { id: env.newId(), type: b.type, props, content: after, children: [] }
        : { ...b, content: after, children: [] },
    );
  // what is indented below the block stays below its end
  parts[parts.length - 1].children = b.children ?? [];
  return { made: made.id, parts, passage };
}

/**
 * Marked lines that follow each other become one code block, blank lines between them included. Lines indented below
 * a marked line go in with their indentation when all of them are marked, else they stay below the code block.
 */
function mergeRuns(doc: Block[], picked: Set<string>) {
  const runs: { blocks: Block[]; all: Block[]; text: string; children: Block[] }[] = [];
  const lines = (b: Block, depth: number): string =>
    [codeText(contentFor(b, { type: 'codeBlock' }) ?? []), ...(b.children ?? []).map((c) => lines(c, depth + 1))]
      .flatMap((t, i) => (i ? [t] : t.split('\n').map((l) => (l ? '  '.repeat(depth) + l : l))))
      .join('\n');
  const goesIn = (b: Block) => picked.has(b.id) && !!inlineOf(b) && b.type !== 'codeBlock';
  const whole = (b: Block): boolean => goesIn(b) && (b.children ?? []).every(whole);
  const walk = (list: Block[]) => {
    let run: Block[] = [];
    const close = (last?: Block) => {
      while (run.length && isBlank(run[run.length - 1]) && !run[run.length - 1].children?.length) run.pop();
      if (run.length) {
        const blocks = run;
        const own = (b: Block) => (b === last ? { ...b, children: [] } : b);
        runs.push({
          blocks,
          all: blocks.flatMap((b) => flat([own(b)])),
          text: blocks.map((b) => lines(own(b), 0)).join('\n'),
          children: last?.children ?? [],
        });
      }
      run = [];
    };
    for (const b of list) {
      if (!goesIn(b) || (!run.length && isBlank(b) && !b.children?.length)) {
        close();
        walk(b.children ?? []);
      } else if (whole(b)) run.push(b);
      else {
        run.push(b);
        close(b);
        walk(b.children ?? []);
      }
    }
    close();
  };
  walk(doc);
  return runs;
}

/** What to change so that everything marked becomes `to`; null when there is nothing to change. */
export function planConversion(doc: Block[], picked: Picked, to: ConvertTo, env: ConvertEnv): Plan | null {
  const all = flat(doc);
  const byId = new Map(all.map((b) => [b.id, b]));
  const chosen = picked.ids.flatMap((id) => byId.get(id) ?? []);
  const single = chosen.length === 1;
  const plan: Plan = { replace: [], update: [], losses: [], sources: [], result: [] };

  if (single && picked.part && CUTTABLE.has(chosen[0].type) && !isAlready(chosen[0], to)) {
    const out = cutOut(chosen[0], picked.part, to, env);
    if (out)
      return {
        ...plan,
        replace: [{ ids: [chosen[0].id], with: out.parts }],
        losses: lossesOf(doc, chosen[0], to, env, out.passage),
        result: [out.made],
      };
  }

  // among several blocks, code and everything without running text stays as it is, and blank lines stay blank
  const able = chosen.filter((b) => inlineOf(b) && (single || b.type !== 'codeBlock'));
  const change = (able.some((b) => !isBlank(b)) ? able.filter((b) => !isBlank(b)) : able).filter(
    (b) => !isAlready(b, to),
  );
  if (!change.length) return null;
  const losses = change.flatMap((b) => lossesOf(doc, b, to, env));
  plan.sources = to.type === 'callout' ? [] : change.map(sourceOf).filter(Boolean);
  const update = (b: Block) => {
    plan.update.push({ id: b.id, type: to.type, props: propsFor(b, to, env), content: contentFor(b, to) });
    plan.result.push(b.id);
  };

  if (to.type !== 'codeBlock' || single) change.forEach(update);
  else {
    const moved = new Map<string, string>();
    for (const run of mergeRuns(doc, new Set(able.map((b) => b.id)))) {
      const [first, ...others] = run.all;
      if (!others.length) {
        update(first);
        continue;
      }
      for (const b of others) moved.set(b.id, first.id);
      if (others.some((b) => b.type === 'callout' && ['frage', 'merksatz'].includes(String(b.props?.kind))))
        losses.push('Bewertung aus dem Wiederholen, falls vorhanden');
      plan.replace.push({
        ids: run.blocks.map((b) => b.id),
        with: [
          {
            id: first.id,
            type: to.type,
            props: propsFor(first, to, env),
            content: [text(run.text)],
            children: run.children,
          },
        ],
      });
      plan.result.push(first.id);
    }
    // a question about a line that went into the code block now points at the code block
    for (const b of all) {
      const next = b.type === 'callout' && !moved.has(b.id) && moved.get(String(b.props?.about ?? ''));
      if (next && !plan.result.includes(b.id)) plan.update.push({ id: b.id, type: b.type, props: { about: next } });
    }
  }
  plan.losses = counted(losses);
  return plan;
}
