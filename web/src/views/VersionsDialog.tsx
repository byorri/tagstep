import { useEffect, useRef, useState } from 'react';
import { type Block, DOC_FORMAT } from '../../../shared/document.ts';
import { toMarkdown } from '../../../shared/markdown.ts';
import { APP_NAME } from '../../../shared/product.ts';
import { api } from '../api.ts';
import { fmtDate } from '../lib/dates.ts';

type Rev = { id: number; revision: number; kind: string; createdAt: string; size: number };
const KIND: Record<string, string> = {
  auto: 'Automatischer Zwischenstand',
  'vor-loeschung': 'Vor größerer Löschung',
  konflikt: 'Kopie aus Konflikt (anderes Gerät)',
  'vor-wiederherstellung': 'Vor einer Wiederherstellung',
  import: 'Original der Übernahme',
};

export function VersionsDialog({
  date,
  onClose,
  beforeRestore,
  afterRestore,
}: {
  date: string;
  onClose: () => void;
  beforeRestore: () => Promise<number>;
  afterRestore: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<Rev[] | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [preview, setPreview] = useState<string>('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    ref.current?.showModal();
    api<Rev[]>(`/api/days/${date}/revisions`)
      .then(setList)
      .catch((e) => setMsg((e as Error).message));
  }, [date]);

  useEffect(() => {
    if (sel == null) return;
    setPreview('Lädt …');
    api<{ doc: Block[] }>(`/api/revisions/${sel}`)
      .then((r) => setPreview(toMarkdown(r.doc) || '(leer)'))
      .catch((e) => setPreview((e as Error).message));
  }, [sel]);

  const restore = async () => {
    if (sel == null) return;
    try {
      const base = await beforeRestore();
      await api(`/api/days/${date}/restore`, {
        method: 'POST',
        json: { revisionId: sel, baseRevision: base, format: DOC_FORMAT },
      });
      afterRestore();
      setMsg('Wiederhergestellt. Der Stand davor ist ebenfalls als Version gesichert.');
    } catch (e) {
      setMsg('Wiederherstellen fehlgeschlagen: ' + (e as Error).message);
    }
  };

  return (
    <dialog ref={ref} className="lp-dialog lp-dialog--wide" onClose={onClose} aria-labelledby="lp-versions-title">
      <div className="lp-dialog__head">
        <h2 id="lp-versions-title">Versionen vom {fmtDate(date)}</h2>
        <button type="button" className="lp-btn lp-btn--ghost" onClick={() => ref.current?.close()}>
          Schließen
        </button>
      </div>
      <p className="lp-muted">
        {APP_NAME} speichert alle 10 Minuten einen Zwischenstand, vor größeren Löschungen und bei Konflikten zwischen
        Geräten.
      </p>
      {msg && (
        <p className="lp-banner" data-tone="info" role="status">
          {msg}
        </p>
      )}
      <div className="lp-versions">
        <ul className="lp-versions__list">
          {list?.length === 0 && <li className="lp-muted">Noch keine Versionen.</li>}
          {list?.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setSel(r.id)} aria-pressed={sel === r.id}>
                <strong>
                  {new Date(r.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
                </strong>
                <span>{KIND[r.kind] ?? r.kind}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="lp-versions__preview">
          {sel == null ? (
            <p className="lp-muted">Wähle links eine Version, um sie anzusehen.</p>
          ) : (
            <>
              <pre>{preview}</pre>
              <button type="button" className="lp-btn lp-btn--primary" onClick={restore}>
                Diese Version wiederherstellen
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
