// Notices for the syntax grammars and colour themes inside the Shiki packages (code blocks). Those packages carry only
// Shiki's own licence, although each grammar comes from another project. tm-grammars and tm-themes, which Shiki is
// generated from, collect the authors' notices. They are installed for that text only and are not passed on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const COLLECTIONS = {
  'langs-precompiled': { from: 'tm-grammars', title: 'Syntaxhervorhebung' },
  themes: { from: 'tm-themes', title: 'Farbschemata für Code' },
} as const;

/** Licences looked at and fine to pass on under the AGPL-3.0. Another one stops the build, so somebody reads it first. */
const ACCEPTED = new Set(['MIT', 'BSD-3-Clause', 'TextMate']);

/** The collection could not name this licence; the text it carries is the MIT licence twice. */
const READ_AS: Record<string, string> = { sass: 'MIT' };

/** Missing in the collection: the terms in the README of the source it names. */
const LOOKED_UP: Record<string, Notice> = {
  yaml: {
    url: 'https://github.com/textmate/yaml.tmbundle',
    licence: 'TextMate',
    text: `Permission to copy, use, modify, sell and distribute this
software is granted. This software is provided "as is" without
express or implied warranty, and with no claim as to its
suitability for any purpose.`,
  },
};

type Notice = { url: string; licence: string; text: string };
type Collection = keyof typeof COLLECTIONS;

const MODULE = /\/node_modules\/@shikijs\/(langs-precompiled|themes)\/dist\/([\w-]+)\.mjs$/;

/** NOTICE of tm-grammars or tm-themes: one part per licence, naming the files it covers. */
function collected(root: string, from: string): Map<string, Notice> {
  const notices = new Map<string, Notice>();
  const parts = readFileSync(join(root, 'node_modules', from, 'NOTICE'), 'utf8').split(/^=+\r?\n(?=Files:)/m);
  for (const part of parts.slice(1)) {
    const m = /^Files: +(.+)\r?\nLicense: +(.+)\r?\nSPDX: +(.+)\r?\n-+\r?\n([\s\S]+)$/.exec(part);
    if (!m) throw new Error(`${from}/NOTICE hat einen unbekannten Aufbau`);
    const [, files = '', url = '', spdx = '', text = ''] = m;
    const notice = { url, licence: spdx, text: text.trim() };
    for (const file of files.split(', ')) notices.set(file.replace(/\.json$/, ''), notice);
  }
  return notices;
}

/** The notices must belong to the version Shiki was generated from. */
function checkVersion(root: string, shiki: Collection, from: string): string {
  const meta = (name: string) => JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8'));
  const { version, devDependencies } = meta(`@shikijs/${shiki}`);
  const wanted = devDependencies[from]?.replace(/^\^/, '');
  if (meta(from).version !== wanted) throw new Error(`@shikijs/${shiki} ${version} braucht ${from} ${wanted} in package.json`);
  return version;
}

/** One section per licence text for the grammars and themes among the bundled modules. */
export function shikiNotices(root: string, moduleIds: Iterable<string>): string[] {
  const used: Record<Collection, Set<string>> = { 'langs-precompiled': new Set(), themes: new Set() };
  for (const id of moduleIds) {
    const m = MODULE.exec(id.replaceAll('\\', '/'));
    if (m) used[m[1] as Collection].add(m[2] ?? '');
  }
  return (Object.keys(used) as Collection[]).flatMap((shiki) => {
    if (!used[shiki].size) return [];
    const { from, title } = COLLECTIONS[shiki];
    const version = checkVersion(root, shiki, from);
    const notices = collected(root, from);
    const sections = new Map<string, Notice & { names: string[] }>();
    for (const name of [...used[shiki]].sort()) {
      const notice = notices.get(name) ?? LOOKED_UP[name];
      if (!notice) throw new Error(`lizenzen.txt: ${name} in @shikijs/${shiki} hat keine Lizenzangabe`);
      const licence = READ_AS[name] ?? notice.licence;
      if (!ACCEPTED.has(licence)) throw new Error(`lizenzen.txt: ${name} in @shikijs/${shiki} steht unter ${licence}, bitte prüfen`);
      const section = sections.get(notice.text) ?? { ...notice, licence, names: [] };
      section.names.push(name);
      sections.set(notice.text, section);
    }
    return [...sections.values()].map((s) =>
      [`${title}: ${s.names.join(', ')}`, `Lizenz: ${s.licence}`, `Quelle: ${s.url}`, `Enthalten in: @shikijs/${shiki} ${version}`, '', s.text].join('\n'),
    );
  });
}
