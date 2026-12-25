import { describe, expect, it } from 'vitest';
import { HL_END, HL_START, splitSnippet } from '../shared/highlight.ts';

const mark = (t: string) => HL_START + t + HL_END;

describe('splitSnippet', () => {
  it('trennt markierte und normale Teile', () => {
    expect(splitSnippet(`a ${mark('flex')} b ${mark('box')}`)).toEqual([
      { text: 'a ', highlighted: false },
      { text: 'flex', highlighted: true },
      { text: ' b ', highlighted: false },
      { text: 'box', highlighted: true },
    ]);
  });
  it('lässt Text ohne Markierung und unvollständige Markierungen stehen', () => {
    expect(splitSnippet('nur Text')).toEqual([{ text: 'nur Text', highlighted: false }]);
    expect(splitSnippet(`x ${HL_START}offen`)).toEqual([{ text: `x ${HL_START}offen`, highlighted: false }]);
    expect(splitSnippet('')).toEqual([]);
  });
});
