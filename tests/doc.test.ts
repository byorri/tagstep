import { describe, expect, it } from 'vitest';
import { documentTitles, indexDocument } from '../shared/document.ts';
import { heading, image, para } from './helpers.ts';

describe('documentTitles', () => {
  it('nimmt Überschriften ohne #tags', () => {
    expect(documentTitles([heading('h', 'Flexbox #css'), para('p', 'x')] as never)).toEqual(['Flexbox']);
  });
  it('nimmt bei Notizen ohne Überschrift den Anfang des ersten Textes', () => {
    expect(
      documentTitles([
        image('i', '/files/a.png', 'bild'),
        para('p', 'Grid Layout #css-grid teilt den Platz in Zeilen und Spalten ein, sehr praktisch'),
      ] as never),
    ).toEqual(['Grid Layout teilt den Platz in Zeilen und Spalten ein, sehr…']);
    expect(documentTitles([])).toEqual([]);
  });
  it('vergibt keine Themen aus Code oder Bildbeschreibungen', () => {
    const { sections } = indexDocument([
      image('i', '/files/a.png', '#box1 gewinnt'),
      para('p', 'normal #css'),
    ] as never);
    expect(sections.map((s) => s.tag)).toEqual(['css']);
  });
});
