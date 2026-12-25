// The files of a playground, apart from the editor itself, so the day can build them without loading CodeMirror.
import { type CodeSource, LANGUAGE_LABELS, type WebLanguage } from '../../../shared/playground.ts';

export type PlaygroundFile = {
  key: string;
  language: WebLanguage;
  /** the code block it came from; null for a file that is new here */
  sourceId: string | null;
  label: string;
  /** the code as it is in the notes (or '' for a new file) */
  original: string;
  code: string;
};

/** `created`: the id of the new code block for each new file that was taken over */
export type ApplyResult = { applied: string[]; changedMeanwhile: string[]; created: Record<string, string> };

/** The files a playground opens with: the section's code blocks, and an empty new file for a missing language. */
export function playgroundFiles(sources: CodeSource[]): PlaygroundFile[] {
  const out: PlaygroundFile[] = [];
  for (const language of ['html', 'css', 'javascript'] as const) {
    const mine = sources.filter((s) => s.language === language);
    const list = mine.length ? mine : [{ id: null, language, code: '' }];
    for (const [i, s] of list.entries())
      out.push({
        key: s.id ?? `neu-${language}`,
        language,
        sourceId: s.id,
        label: LANGUAGE_LABELS[language] + (list.length > 1 ? ` ${i + 1}` : ''),
        original: s.code,
        code: s.code,
      });
  }
  return out;
}
