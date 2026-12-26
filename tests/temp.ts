// The tests make thousands of temporary folders. All of them lie in one folder of the run, which goes at the end.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function setup(): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'lernpilot-tests-'));
  // the test processes start later and take these over
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = dir;
  return () => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      console.warn(`Temporärer Ordner der Tests bleibt liegen: ${dir} (${(e as Error).message})`);
    }
  };
}
