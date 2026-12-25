// Windows data protection (DPAPI): what is protected here can be read again only by the same Windows user on the same
// PC. Node.js has no access to DPAPI, so the starter (LernPilot.exe) does it; the text goes through stdin and stdout,
// never onto a command line.
import { execFileSync } from 'node:child_process';

export type Vault = { protect(text: string): string; unprotect(blob: string): string };

export function windowsVault(starter: string): Vault {
  const run = (mode: string, input: Buffer) =>
    execFileSync(starter, [mode], { input, windowsHide: true, timeout: 15_000, stdio: ['pipe', 'pipe', 'ignore'] });
  return {
    protect: (text) => run('--schuetzen', Buffer.from(text, 'utf8')).toString('base64'),
    unprotect: (blob) => run('--entschuetzen', Buffer.from(blob, 'base64')).toString('utf8'),
  };
}
