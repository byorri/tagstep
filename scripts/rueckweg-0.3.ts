// Usage (Tagstep beendet): npm run rueckweg-0.3 -- "<Datenordner 0.4>" "<neuer Ordner für 0.3>"
import { downgradeTo03 } from '../server/downgrade.ts';

const [source, target] = process.argv.slice(2);
if (!source || !target) {
  console.error('Aufruf: npm run rueckweg-0.3 -- "<Datenordner 0.4>" "<neuer Ordner für 0.3>"');
  process.exit(1);
}
try {
  const r = downgradeTo03(source, target);
  console.log(
    `Neuer Ordner für 0.3: ${r.target} (${r.days} ${r.days === 1 ? 'Tag' : 'Tage'}, ${r.changes.length} Stellen in Text umgewandelt)`,
  );
  for (const c of r.changes) console.log(`  ${c.date} ${c.block}: ${c.was}`);
  console.log(`Liste auch in ${r.target}\\RUECKWEG-0.3.md. Der 0.4-Ordner ist unverändert.`);
} catch (e) {
  console.error('Rückweg abgebrochen:', (e as Error).message);
  process.exit(1);
}
