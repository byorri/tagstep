import { StableLabel } from '../../components/StableLabel.tsx';
import { fmtTime } from '../../lib/dates.ts';
import type { SyncState } from '../../sync.ts';

// Short on purpose: the status keeps the width of the longest text (StableLabel), so the header never moves while
// typing. The longer explanation is in the tooltip.
const STATUS_TEXT = {
  laden: 'Lädt …',
  gespeichert: 'Gespeichert',
  ungespeichert: 'Ungesendete Änderung',
  speichert: 'Speichert …',
  fehler: 'Speichern fehlgeschlagen',
};
const AWAY = { offline: 'Offline', abgemeldet: 'Abgemeldet' };
/** Without the server: where the text is. Never more than what is certain, the words are a promise. */
const KEPT = { ja: ', lokal gespeichert', folgt: ', speichert …', abgelehnt: ', nicht gespeichert', leer: '' };
const ON_SERVER = ', alles gespeichert';
// tabular figures (CSS) make every time as wide as 00:00
const SPACE_FOR = [
  ...Object.values(STATUS_TEXT),
  'Gespeichert 00:00',
  ...Object.values(AWAY).flatMap((away) => [...Object.values(KEPT), ON_SERVER].map((kept) => away + kept)),
];

export function saveLabel({ status, savedAt, onDevice, unsent }: SyncState): string {
  if (status === 'offline' || status === 'abgemeldet')
    return AWAY[status] + (unsent || onDevice === 'leer' ? KEPT[onDevice] : ON_SERVER);
  return status === 'gespeichert' && savedAt ? `Gespeichert ${fmtTime(savedAt)}` : STATUS_TEXT[status];
}

function saveHint({ status, onDevice, unsent }: SyncState): string | undefined {
  if (!unsent || (status !== 'offline' && status !== 'abgemeldet' && status !== 'fehler')) return undefined;
  const why = { offline: 'Keine Verbindung', abgemeldet: 'Abgemeldet', fehler: 'Der Server hat nicht gespeichert' }[
    status
  ];
  const then = status === 'abgemeldet' ? 'nach dem Anmelden gesendet' : 'automatisch nachgereicht';
  if (onDevice === 'ja') return `${why}. Dein Text ist auf diesem Gerät gespeichert und wird ${then}.`;
  if (onDevice === 'abgelehnt')
    return `${why}, und der Browser-Speicher nimmt nichts an. Dein Text steht nur in diesem Tab.`;
  return `${why}.`;
}

export function SaveStatus({ state }: { state: SyncState }) {
  return (
    <span className="lp-status" data-status={state.status} role="status" aria-live="polite" title={saveHint(state)}>
      <StableLabel text={saveLabel(state)} options={SPACE_FOR} />
    </span>
  );
}
