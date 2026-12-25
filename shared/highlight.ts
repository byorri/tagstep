// Search hits mark the matched words with two control characters, which cannot occur in typed text.
// The server wraps matches (SQLite snippet()), the web app turns them into <mark> elements.

export const HL_START = '\u0001';
export const HL_END = '\u0002';

export type SnippetPart = { text: string; highlighted: boolean };

export function splitSnippet(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  let rest = snippet;
  for (let start = rest.indexOf(HL_START); start !== -1; start = rest.indexOf(HL_START)) {
    const end = rest.indexOf(HL_END, start + 1);
    if (end === -1) break;
    if (start > 0) parts.push({ text: rest.slice(0, start), highlighted: false });
    parts.push({ text: rest.slice(start + 1, end), highlighted: true });
    rest = rest.slice(end + 1);
  }
  if (rest) parts.push({ text: rest, highlighted: false });
  return parts;
}
