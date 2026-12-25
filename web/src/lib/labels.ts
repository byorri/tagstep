import { CALLOUT_LABELS, isCalloutKind } from '../../../shared/document.ts';

const PLAIN_LABELS: Record<string, string> = { text: 'Text', code: 'Code', bild: 'Bild' };

/** 'Frage, offen', 'Merksatz', 'Code' … for any entry kind the index knows. */
export function entryKindLabel(kind: string, status?: string | null): string {
  if (!isCalloutKind(kind)) return PLAIN_LABELS[kind] ?? kind;
  if (kind !== 'frage') return CALLOUT_LABELS[kind];
  return status === 'geklaert' ? 'Frage, geklärt' : 'Frage, offen';
}
