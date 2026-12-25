import { StableLabel } from '../../components/StableLabel.tsx';
import { fmtTime } from '../../lib/dates.ts';
import type { SyncState } from '../../sync.ts';

// Short on purpose: the status keeps the width of the longest text (StableLabel), so the header never moves while
// typing. The longer explanation is in the tooltip.
const STATUS_TEXT: Record<SyncState['status'], string> = {
  laden: 'Lädt …',
  gespeichert: 'Gespeichert',
  ungespeichert: 'Ungesendete Änderung',
  speichert: 'Speichert …',
  offline: 'Offline, lokal gesichert',
  abgemeldet: 'Abgemeldet, lokal gesichert',
  fehler: 'Speichern fehlgeschlagen',
};
const SAVED_OFFLINE = 'Offline, alles gespeichert';
// tabular figures (CSS) make every time as wide as 00:00
const SPACE_FOR = [...Object.values(STATUS_TEXT), 'Gespeichert 00:00', SAVED_OFFLINE];

const HINT: Partial<Record<SyncState['status'], string>> = {
  offline: 'Keine Verbindung. Alles bleibt auf diesem Gerät gesichert und wird automatisch nachgereicht.',
  abgemeldet: 'Abgemeldet. Alles bleibt auf diesem Gerät gesichert und wird nach dem Anmelden gesendet.',
  fehler: 'Der Server hat nicht gespeichert. Dein Text ist auf diesem Gerät gesichert und wird erneut gesendet.',
};

export function SaveStatus({ state, online }: { state: SyncState; online: boolean }) {
  const status = !online && state.status !== 'gespeichert' ? 'offline' : state.status;
  const text =
    status !== 'gespeichert'
      ? STATUS_TEXT[status]
      : !online
        ? SAVED_OFFLINE
        : state.savedAt
          ? `Gespeichert ${fmtTime(state.savedAt)}`
          : STATUS_TEXT.gespeichert;
  return (
    <span className="lp-status" data-status={status} role="status" aria-live="polite" title={HINT[status]}>
      <span className="lp-status__dot" aria-hidden="true" />
      <StableLabel text={text} options={SPACE_FOR} />
    </span>
  );
}
