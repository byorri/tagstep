import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultHome, PRODUCTION_MARKER, PRODUCTION_PORT, refuseProductionPort } from '../server/config.ts';

const saved = process.env.LERNPILOT_HOME;
afterEach(() => {
  if (saved === undefined) delete process.env.LERNPILOT_HOME;
  else process.env.LERNPILOT_HOME = saved;
});

describe('Trennung von Entwicklung und Produktion', () => {
  // this checkout is never the installed one; the marker is only written by tools/windows/install.ps1
  it('läuft hier ohne Produktionsmarkierung', () => {
    expect(existsSync(PRODUCTION_MARKER)).toBe(false);
  });
  it('verweigert den Ordner mit den echten Lerndaten ohne LERNPILOT_HOME', () => {
    delete process.env.LERNPILOT_HOME;
    expect(() => defaultHome()).toThrow(/LERNPILOT_HOME/);
  });
  it('nimmt den ausdrücklich gesetzten Datenordner', () => {
    process.env.LERNPILOT_HOME = 'C:/temp/lernpilot-test';
    expect(defaultHome()).toBe('C:/temp/lernpilot-test');
  });
  it('überlässt Port 8430 der Produktivinstallation', () => {
    expect(() => refuseProductionPort(PRODUCTION_PORT)).toThrow(/8430/);
    expect(() => refuseProductionPort(8441)).not.toThrow();
  });
});
