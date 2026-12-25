import { useEffect, useRef, useState } from 'react';
import { api } from '../api.ts';
import { type Hit, Snippet } from '../components/SearchHit.tsx';
import { fmtShort, localToday, nextWorkday } from '../lib/dates.ts';
import { entryKindLabel } from '../lib/labels.ts';
import { dayHref, parseHash, printHref } from '../lib/route.ts';

type Cmd = { id: string; label: string; hint?: string; run: () => void; words: string };

const MAX_HITS = 8;
const TYPING_PAUSE_MS = 150;
/** "14.12.", "14.12.26", "14.12.2026" */
const DATE_INPUT = /^(\d{1,2})\.(\d{1,2})\.?(\d{2,4})?$/;

export function CommandPalette({
  onClose,
  actions,
}: {
  onClose: () => void;
  actions: { toggleSide: () => void; focus: () => void; help: () => void; theme: () => void; width: () => void };
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const go = (hash: string) => () => {
    location.hash = hash;
  };
  const today = localToday();
  const current = parseHash(location.hash);
  const cmds: Cmd[] = [
    { id: 'heute', label: 'Heute öffnen', run: go(dayHref(today)), words: 'heute today tag' },
    {
      id: 'gestern',
      label: 'Letzten Unterrichtstag öffnen',
      run: go(dayHref(nextWorkday(today, -1))),
      words: 'gestern letzter vorher',
    },
    {
      id: 'woche',
      label: 'Wochenübersicht und Archiv',
      run: go('#/uebersicht'),
      words: 'woche übersicht archiv kalender kw',
    },
    { id: 'themen', label: 'Themen', run: go('#/themen'), words: 'themen tags hashtag' },
    { id: 'fragen', label: 'Offene Fragen', run: go('#/fragen/offen'), words: 'fragen offen' },
    {
      id: 'wdh',
      label: 'Wiederholen mit Karteikarten',
      run: go('#/wiederholen'),
      words: 'wiederholen lernen karteikarten prüfung üben',
    },
    { id: 'merk', label: 'Merksätze', run: go('#/fragen/merksatz'), words: 'merksätze merksatz wichtig' },
    { id: 'fehler', label: 'Fehler und Lösungen', run: go('#/fragen/fehler'), words: 'fehler lösungen bugs' },
    {
      id: 'suche',
      label: q ? `Volltextsuche nach „${q}“` : 'Volltextsuche mit Filtern',
      run: go('#/suche' + (q ? '?q=' + encodeURIComponent(q) : '')),
      words: 'suche suchen filter ' + q,
    },
    {
      id: 'fokus',
      label: 'Fokusmodus an/aus',
      hint: 'Strg+Umschalt+F',
      run: actions.focus,
      words: 'fokus konzentration vollbild',
    },
    {
      id: 'leiste',
      label: 'Seitenleiste ein-/ausblenden',
      hint: 'Strg+<',
      run: actions.toggleSide,
      words: 'seitenleiste menü leiste',
    },
    { id: 'theme', label: 'Hell/Dunkel wechseln', run: actions.theme, words: 'dunkel hell theme farbe nacht' },
    {
      id: 'breite',
      label: 'Breite der Mitschrift wechseln (Standard, Breit, Volle Breite)',
      run: actions.width,
      words: 'breite breit schmal voll bildschirm monitor screenshots',
    },
    {
      id: 'hilfe',
      label: 'Tastenkürzel und Hilfe',
      hint: '?',
      run: actions.help,
      words: 'hilfe tastenkürzel shortcuts',
    },
    {
      id: 'druck',
      label: 'Drucken oder als PDF/Markdown exportieren (Tag, Woche, Zeitraum)',
      run: go(printHref(current.view === 'tag' ? current.date : today)),
      words: 'drucken pdf export markdown woche zeitraum ausdruck',
    },
    {
      id: 'einst',
      label: 'Einstellungen, Sicherung, Export',
      run: go('#/einstellungen'),
      words: 'einstellungen backup sicherung export passwort',
    },
  ];

  const ql = q.trim().toLowerCase();
  const dateMatch = DATE_INPUT.exec(ql);
  const extra: Cmd[] = [];
  if (dateMatch) {
    const y = dateMatch[3] ? (dateMatch[3].length === 2 ? '20' + dateMatch[3] : dateMatch[3]) : today.slice(0, 4);
    const iso = `${y}-${dateMatch[2].padStart(2, '0')}-${dateMatch[1].padStart(2, '0')}`;
    extra.push({ id: 'datum', label: `Tag ${fmtShort(iso)}${y} öffnen`, run: go(dayHref(iso)), words: '' });
  }
  const shown = [
    ...extra,
    ...cmds.filter((c) => !ql || c.words.includes(ql) || c.label.toLowerCase().includes(ql) || c.id === 'suche'),
  ].slice(0, ql ? 6 : 13);

  useEffect(() => {
    setSel(0);
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    const t = window.setTimeout(() => {
      api<{ results: Hit[] }>(`/api/search?limit=${MAX_HITS}&q=${encodeURIComponent(q)}`)
        .then((r) => setHits(r.results))
        .catch(() => setHits([]));
    }, TYPING_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [q]);

  const all: { key: string; run: () => void }[] = [
    ...shown.map((c) => ({ key: 'c' + c.id, run: c.run })),
    ...hits.map((h) => ({ key: 'h' + h.date + h.id, run: go(dayHref(h.date, h.id)) })),
  ];
  const pick = (i: number) => {
    const item = all[i];
    if (!item) return;
    ref.current?.close();
    item.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, all.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(s - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(sel);
    }
  };

  useEffect(() => {
    document.getElementById('lp-pal-' + sel)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  return (
    <dialog
      ref={ref}
      className="lp-dialog lp-palette"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      aria-label="Suchen und Befehle"
    >
      <input
        name="q"
        className="lp-palette__input"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={onKey}
        placeholder="Suchen, Datum (14.12.) oder Befehl …"
        role="combobox"
        aria-expanded="true"
        aria-controls="lp-pal-list"
        aria-activedescendant={'lp-pal-' + sel}
        aria-label="Suchen oder Befehl"
      />
      <ul id="lp-pal-list" className="lp-palette__list" role="listbox">
        {shown.map((c, i) => (
          <li
            key={c.id}
            id={'lp-pal-' + i}
            role="option"
            aria-selected={sel === i}
            onClick={() => pick(i)}
            onMouseMove={() => setSel(i)}
          >
            <span>{c.label}</span>
            {c.hint && <kbd>{c.hint}</kbd>}
          </li>
        ))}
        {hits.length > 0 && (
          <li className="lp-palette__group" role="presentation">
            Treffer
          </li>
        )}
        {hits.map((h, j) => {
          const i = shown.length + j;
          return (
            <li
              key={h.date + h.id}
              id={'lp-pal-' + i}
              role="option"
              aria-selected={sel === i}
              className="lp-palette__hit"
              onClick={() => pick(i)}
              onMouseMove={() => setSel(i)}
            >
              <span className="lp-hit__date">
                {fmtShort(h.date)} {entryKindLabel(h.kind, h.status)}
                {h.heading ? `, ${h.heading}` : ''}
              </span>
              <span className="lp-palette__snip">
                <Snippet text={h.snippet} />
              </span>
            </li>
          );
        })}
      </ul>
      <p className="lp-palette__foot">Pfeiltasten wählen, Enter öffnet, Esc schließt.</p>
    </dialog>
  );
}
