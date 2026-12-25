// Usage (Tagstep beendet): npm run rueckweg-0.5 -- "<Datenordner 0.6>" "<neuer Ordner für 0.5>"
import { downgradeTo05 } from '../server/downgrade.ts';

const [source, target] = process.argv.slice(2);
if (!source || !target) {
  console.error('Aufruf: npm run rueckweg-0.5 -- "<Datenordner 0.6>" "<neuer Ordner für 0.5>"');
  process.exit(1);
}
try {
  const r = downgradeTo05(source, target);
  console.log(
    `Neuer Ordner für 0.5: ${r.target} (${r.days} ${r.days === 1 ? 'Tag' : 'Tage'}, ${r.changes.length} ${r.changes.length === 1 ? 'Live-Vorschau' : 'Live-Vorschauen'} entfernt)`,
  );
  for (const c of r.changes) console.log(`  ${c.date} ${c.block}: ${c.was}`);
  if (r.versions) console.log(`  dazu ${r.versions} ${r.versions === 1 ? 'Version' : 'Versionen'} mit Live-Vorschau`);
  console.log(`Liste auch in ${r.target}\\RUECKWEG-0.5.md. Der 0.6-Ordner ist unverändert.`);
} catch (e) {
  console.error('Rückweg abgebrochen:', (e as Error).message);
  process.exit(1);
}
