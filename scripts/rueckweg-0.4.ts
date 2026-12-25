// Usage (Tagstep beendet): npm run rueckweg-0.4 -- "<Datenordner 0.5>" "<neuer Ordner für 0.4>"
import { downgradeTo04 } from '../server/downgrade.ts';

const [source, target] = process.argv.slice(2);
if (!source || !target) {
  console.error('Aufruf: npm run rueckweg-0.4 -- "<Datenordner 0.5>" "<neuer Ordner für 0.4>"');
  process.exit(1);
}
try {
  const r = downgradeTo04(source, target);
  console.log(
    `Neuer Ordner für 0.4: ${r.target} (${r.days} ${r.days === 1 ? 'Tag' : 'Tage'}, ${r.changes.length} Spalten aufgelöst)`,
  );
  for (const c of r.changes) console.log(`  ${c.date} ${c.block}: ${c.was}`);
  if (r.versions) console.log(`  dazu ${r.versions} ${r.versions === 1 ? 'Version' : 'Versionen'} mit Spalten`);
  console.log(`Liste auch in ${r.target}\\RUECKWEG-0.4.md. Der 0.5-Ordner ist unverändert.`);
} catch (e) {
  console.error('Rückweg abgebrochen:', (e as Error).message);
  process.exit(1);
}
