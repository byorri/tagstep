// Runs once before all tests. The first process query through PowerShell on a fresh Windows takes 3 to 9 s, on a busy CI
// runner more than the 15 s server/instance.ts waits; the process then counts as unreadable and two tests fail. So the
// slow first one happens here, alone. The limit in the server and what the tests expect stay as they are.
import { spawnSync } from 'node:child_process';

export default function setup(): void {
  if (process.platform !== 'win32') return;
  const query = 'Get-CimInstance Win32_Process -Filter "ProcessId=0" | Out-Null';
  spawnSync('powershell.exe', ['-NoProfile', '-Command', query], { timeout: 120_000, windowsHide: true });
}
