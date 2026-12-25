import { describe, expect, it } from 'vitest';
import { canFormat, formatCode } from '../web/src/editor/formatCode.ts';

describe('Code formatieren', () => {
  it('formatiert CSS, JavaScript, TypeScript, JSON und HTML', async () => {
    expect(await formatCode('.box{display:flex;justify-content:center}', 'css')).toBe(
      '.box {\n  display: flex;\n  justify-content: center;\n}',
    );
    expect(await formatCode('const a={b:1,c:[1,2]}', 'javascript')).toBe('const a = { b: 1, c: [1, 2] };');
    expect(await formatCode('let n:number=1', 'typescript')).toBe('let n: number = 1;');
    expect(await formatCode('{"a":1,"b":[true,null]}', 'json')).toBe('{ "a": 1, "b": [true, null] }');
    expect(await formatCode('<section><div class="box">A</div></section>', 'html')).toContain(
      '<div class="box">A</div>',
    );
  });

  it('ändert die Bedeutung nicht: Zeilen ohne Semikolon bleiben getrennt', async () => {
    // without the semicolon a reformatter that joins lines would call the string as a function
    const out = await formatCode("const a = 1\n;['x'].forEach(f)", 'javascript');
    expect(out).toBe('const a = 1;\n["x"].forEach(f);');
  });

  it('wirft bei kaputtem Code, statt etwas zurückzugeben', async () => {
    await expect(formatCode('.box { display: flex', 'css')).rejects.toThrow();
    await expect(formatCode('function (', 'javascript')).rejects.toThrow();
    await expect(formatCode('{"a": }', 'json')).rejects.toThrow();
  });

  it('bietet Formatieren nur für bekannte Sprachen an', () => {
    expect(canFormat('css')).toBe(true);
    expect(canFormat('python')).toBe(false);
    expect(canFormat(undefined)).toBe(false);
    expect(canFormat('__proto__')).toBe(false);
  });
});
