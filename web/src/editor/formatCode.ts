// Formats a code block with Prettier, in the browser and only on request. Prettier parses and reprints;
// it never runs the code. Code it cannot parse is left exactly as it was (formatCode throws).

type Plugin = { default?: unknown } & Record<string, unknown>;
type Setup = { parser: string; plugins: () => Promise<Plugin[]> };

// loaded on first use, so the editor does not carry Prettier's parsers
const js = () => Promise.all([import('prettier/plugins/babel'), import('prettier/plugins/estree')]);
const css = () => Promise.all([import('prettier/plugins/postcss')]);
const html = () =>
  Promise.all([
    import('prettier/plugins/html'),
    import('prettier/plugins/postcss'),
    import('prettier/plugins/babel'),
    import('prettier/plugins/estree'),
  ]);

const SETUPS: Record<string, Setup> = {
  javascript: { parser: 'babel', plugins: js },
  jsx: { parser: 'babel', plugins: js },
  typescript: { parser: 'babel-ts', plugins: js },
  tsx: { parser: 'babel-ts', plugins: js },
  json: { parser: 'json', plugins: js },
  jsonc: { parser: 'jsonc', plugins: js },
  css: { parser: 'css', plugins: css },
  scss: { parser: 'scss', plugins: css },
  less: { parser: 'less', plugins: css },
  html: { parser: 'html', plugins: html },
  'vue-html': { parser: 'html', plugins: html },
};

// own keys only: 'toString' or '__proto__' must not count as a language
export const canFormat = (language: unknown): language is string =>
  typeof language === 'string' && Object.hasOwn(SETUPS, language);

/** Prettier itself could not be loaded (offline before its first use), as opposed to code it cannot parse */
export class FormatterUnavailable extends Error {}

export async function formatCode(code: string, language: string): Promise<string> {
  if (!canFormat(language)) throw new Error('Diese Sprache kann nicht formatiert werden');
  const setup = SETUPS[language];
  const [{ format }, plugins] = await Promise.all([import('prettier/standalone'), setup.plugins()]).catch(() => {
    throw new FormatterUnavailable();
  });
  const out = await format(code, { parser: setup.parser, plugins: plugins as never });
  return out.replace(/\n$/, ''); // Prettier ends files with a newline, a block does not need one
}
