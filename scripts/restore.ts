// Usage: npm run restore -- "<Sicherungsordner oder Sicherungsdatei.zip>" [lernpilot-<zeit>.sqlite]
import { defaultHome } from '../server/config.ts';
import { restoreBackup, restoreBackupFile } from '../server/restore.ts';

const [source, snap] = process.argv.slice(2);
if (!source) {
  console.error('Aufruf: npm run restore -- "<Sicherungsordner oder Sicherungsdatei.zip>" [Sicherungsstand.sqlite]');
  process.exit(1);
}
try {
  const r = source.toLowerCase().endsWith('.zip')
    ? await restoreBackupFile(defaultHome(), source)
    : await restoreBackup(defaultHome(), source, snap);
  console.log(`Wiederhergestellt: ${r.snapshot} (${r.days} Tage, ${r.filesRestored} Bilder zurückkopiert)`);
  if (r.safetyCopy) console.log(`Vorheriger Stand gesichert als: ${r.safetyCopy}`);
  if (r.filesMissing.length) console.log(`WARNUNG: ${r.filesMissing.length} Bilder fehlen in der Sicherung.`);
} catch (e) {
  console.error('Wiederherstellung abgebrochen:', (e as Error).message);
  process.exit(1);
}
