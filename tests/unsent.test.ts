// The error page shows what the server does not have yet, and nothing it already has.
import { describe, expect, it } from 'vitest';
import type { Block } from '../shared/document.ts';
import { textOf, unsentText } from '../web/src/lib/dayText.ts';
import { heading, para } from './helpers.ts';

const saved = [heading('h', 'Normalformen'), para('a', 'Erster Satz.')] as Block[];

describe('Noch nicht auf dem Server', () => {
  it('nennt nur Neues und Geändertes', () => {
    const now = [saved[0], para('a', 'Erster Satz, geändert.'), para('b', 'Zweiter Satz.')] as Block[];
    expect(unsentText(now, saved)).toBe('Erster Satz, geändert.\nZweiter Satz.');
  });

  it('eine andere Reihenfolge der Eigenschaften ist keine Änderung', () => {
    const { id, type, content, children } = saved[1] as Record<string, unknown>;
    const same = { children, content, props: { textColor: 'default' }, type, id } as unknown as Block;
    expect(unsentText([saved[0], same], saved)).toBe('');
  });

  it('der ganze Tag, wenn der Stand auf dem Server unbekannt ist', () => {
    expect(unsentText(saved, null)).toBe(textOf(saved));
  });

  it('gibt auch einen Inhalt heraus, an dem die Anzeige gescheitert ist', () => {
    const broken = [
      { id: 'x', type: 'paragraph', content: [{ type: 'text', text: 'Rest' }, null] },
    ] as unknown as Block[];
    expect(textOf(broken)).toContain('Rest');
  });
});
