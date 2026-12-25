// Release signing keys (ADR 0009). The publisher runs this on a private PC; nothing here touches the network.
//   node tools/release/schluessel.mjs neu --rolle release|notfall --ziel <Ordner außerhalb des Repositorys>
//   node tools/release/schluessel.mjs pruefen <Schlüsseldatei>     (Passphrase und Datei noch in Ordnung?)
//   node tools/release/schluessel.mjs eintragen <Schlüsseldatei>   (öffentlichen Schlüssel in product.json aufnehmen)
//   node tools/release/schluessel.mjs austragen <Schlüssel-ID>     (nach einem Wechsel oder Verlust)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDetached } from '../../server/release.ts';
import { askHidden, decryptKey, encryptKey, MIN_PASSPHRASE, newKeyPair, readJson, signDetached } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PRODUCT = join(ROOT, 'product.json');
const [cmd, ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const die = (text) => {
  console.error(`ABBRUCH: ${text}`);
  process.exit(1);
};

if (cmd === 'neu') {
  const role = opt('--rolle');
  const target = opt('--ziel');
  if (!['release', 'notfall'].includes(role)) die('--rolle release oder --rolle notfall angeben');
  if (!target) die('--ziel <Ordner> angeben (außerhalb des Repositorys, z. B. auf dem verschlüsselten Datenträger)');
  const dir = resolve(target);
  if (!relative(ROOT, dir).startsWith('..')) die('Der Zielordner liegt im Repository. Schlüssel gehören nie ins Repository.');
  console.log(`Neuer ${role}-Schlüssel. Passphrase: mindestens ${MIN_PASSPHRASE} Zeichen, im Passwortmanager ablegen.`);
  const pass = await askHidden('Passphrase: ');
  if ((await askHidden('Passphrase wiederholen: ')) !== pass) die('Die Eingaben stimmen nicht überein.');
  const { privateKey, publicKey, id } = newKeyPair();
  const file = encryptKey(privateKey, pass, role);
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${role}-${id}.json`);
  if (existsSync(out)) die(`${out} gibt es schon.`);
  writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`, { flag: 'wx' });
  // the round trip proves the file opens with this passphrase before anything depends on it
  decryptKey(readJson(out), pass);
  console.log(`\nGespeichert: ${out}\nSchlüssel-ID: ${id}\nÖffentlicher Schlüssel: ${publicKey}`);
  console.log(`\nNächste Schritte:\n- Datei zusätzlich offline sichern (zweiter Datenträger), Passphrase getrennt davon.`);
  console.log(`- node tools/release/schluessel.mjs eintragen "${out}"`);
} else if (cmd === 'pruefen') {
  const fileName = rest[0] ?? die('Schlüsseldatei angeben');
  const file = readJson(fileName);
  const key = decryptKey(file, await askHidden('Passphrase: '));
  const probe = Buffer.from(`probe ${new Date().toISOString()}`);
  verifyDetached(probe, signDetached(probe, key, file.keyId), [{ id: file.keyId, role: file.role, publicKey: file.publicKey }]);
  const listed = readJson(PRODUCT).release.keys.some((k) => k.id === file.keyId);
  console.log(`In Ordnung: ${file.role}-Schlüssel ${file.keyId}, erstellt ${file.created.slice(0, 10)}, ${listed ? 'in' : 'NICHT in'} product.json eingetragen.`);
} else if (cmd === 'eintragen') {
  const file = readJson(rest[0] ?? die('Schlüsseldatei angeben'));
  const product = readJson(PRODUCT);
  if (product.release.keys.some((k) => k.id === file.keyId)) die(`${file.keyId} ist schon eingetragen.`);
  product.release.keys.push({ id: file.keyId, role: file.role, publicKey: file.publicKey });
  writeFileSync(PRODUCT, `${JSON.stringify(product, null, 2)}\n`);
  console.log(`Eingetragen: ${file.role} ${file.keyId}. Wirksam für Nutzer erst mit der nächsten App-Version, die das enthält.`);
} else if (cmd === 'austragen') {
  const id = rest[0] ?? die('Schlüssel-ID angeben');
  const product = readJson(PRODUCT);
  const keys = product.release.keys.filter((k) => k.id !== id);
  if (keys.length === product.release.keys.length) die(`${id} ist nicht eingetragen.`);
  if (!keys.some((k) => k.role === 'release')) console.warn('Hinweis: Danach ist kein Release-Schlüssel mehr eingetragen.');
  product.release.keys = keys;
  writeFileSync(PRODUCT, `${JSON.stringify(product, null, 2)}\n`);
  console.log(`Ausgetragen: ${id}.`);
} else {
  die('Befehl: neu | pruefen | eintragen | austragen (siehe Kopf der Datei)');
}
