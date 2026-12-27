import { useEffect, useState } from 'react';
import type { AutostartState } from '../../../../server/autostart.ts';
import { APP_NAME } from '../../../../shared/product.ts';
import { api } from '../../api.ts';
import { Setting } from './Setting.tsx';

type Info = { state: AutostartState; canChange: boolean };

/** Whether the Windows app starts with Windows. Windows can change that too, so it is read again with every return to the page. */
export function AutostartSetting() {
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ask = async (on?: boolean) => {
    setBusy(on !== undefined);
    try {
      setInfo(await api<Info>('/api/autostart', on === undefined ? {} : { method: 'PUT', json: { on } }));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: ask only talks to the server
  useEffect(() => {
    const read = () => void ask();
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);

  return (
    <Setting
      label="Autostart"
      help={`${APP_NAME} startet dann im Hintergrund, sobald du dich an Windows anmeldest. Ein Fenster öffnet sich dabei nicht.`}
    >
      {info?.state === 'gesperrt' ? (
        <p className="lp-banner" data-tone="info" role="status">
          In Windows ausgeschaltet. {APP_NAME} ist eingetragen, wird aber nicht gestartet. Einschalten lässt es sich nur
          dort: Windows-Einstellungen → Apps → Autostart.
        </p>
      ) : (
        info && (
          <>
            <label className="lp-check">
              <input
                type="checkbox"
                checked={info.state === 'ein'}
                disabled={busy || !info.canChange}
                onChange={(e) => void ask(e.target.checked)}
              />
              Beim Anmelden an Windows starten
            </label>
            <p role="status">Zurzeit {info.state === 'ein' ? 'eingeschaltet' : 'ausgeschaltet'}.</p>
            {!info.canChange && <p className="lp-help">Ändern geht nur an dem PC, auf dem {APP_NAME} läuft.</p>}
          </>
        )
      )}
      {error && (
        <p className="lp-banner" data-tone="warn" role="alert">
          {error}
        </p>
      )}
    </Setting>
  );
}
