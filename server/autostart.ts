// Whether the Windows app starts when the user signs in to Windows. The shortcut and Windows' own switch for it are the
// starter's business (tools/package/launcher/Autostart.cs); nothing is remembered here, every answer is read anew.
import { execFile } from 'node:child_process';

/** 'gesperrt': the shortcut is there, but it was turned off in Windows itself (Settings, Apps, Startup) */
export type AutostartState = 'ein' | 'aus' | 'gesperrt';
/** Reads the state; with `on` it first turns the start on or off. */
export type Autostart = (on?: boolean) => Promise<AutostartState>;

const isState = (s: string): s is AutostartState => s === 'ein' || s === 'aus' || s === 'gesperrt';

export function windowsAutostart(starter: string): Autostart {
  return (on) =>
    new Promise((resolve, reject) => {
      const mode = on === undefined ? '--autostart' : on ? '--autostart-ein' : '--autostart-aus';
      execFile(starter, [mode], { windowsHide: true, timeout: 15_000 }, (error, stdout) => {
        const answer = stdout.trim();
        if (!error && isState(answer)) resolve(answer);
        else reject(new Error(answer || 'Der Starter der Windows-App antwortet nicht.'));
      });
    });
}
