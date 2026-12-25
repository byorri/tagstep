import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DayRail } from '../web/src/views/day/DayRail.tsx';
import { callout, heading } from './helpers.ts';

const part = (text: string, styles = {}) => ({ type: 'text', text, styles });
const html = (doc: unknown[]) =>
  renderToStaticMarkup(createElement(DayRail, { doc: doc as never, date: '2026-12-10' }));

describe('Randleiste des Tages (DayRail)', () => {
  it('zeigt Text in Code-Formatierung in „Markiert“ und in der Gliederung', () => {
    const inCode = [part('Bei '), part('flex-direction: column', { code: true }), part(' tauschen die Achsen.')];
    const out = html([
      { ...heading('h', ''), content: [part('Das Element '), part('main', { code: true }), part(' #html')] },
      { ...callout('m', 'merksatz', ''), content: inCode },
    ]);
    expect(out).toContain('Bei flex-direction: column tauschen die Achsen.');
    expect(out).toContain('>Das Element main<');
  });
  it('macht aus einer Raute in Code-Formatierung weiterhin kein Thema', () => {
    const out = html([
      { ...callout('m', 'tipp', ''), content: [part('Selektor '), part('#kasten', { code: true }), part(' #css')] },
    ]);
    expect(out).toContain('Selektor #kasten #css');
    expect(out).toContain('#/themen/css');
    expect(out).not.toContain('#/themen/kasten');
  });
});
