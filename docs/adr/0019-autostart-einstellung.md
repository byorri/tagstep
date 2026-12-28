# ADR 0019: Autostart der Windows-App in den Einstellungen

Stand 27.12.2026, für 0.7.0-beta.10.

## Problem
Ob Tagstep beim Anmelden an Windows startet, fragt bisher nur das Setup. Wer es später ändern will, muss das Setup noch einmal ausführen
oder die Verknüpfung im Autostart-Ordner suchen. Ob der Autostart wirklich greift, steht nirgends: Windows hat unter *Einstellungen → Apps →
Autostart* einen eigenen Schalter, der die Verknüpfung stehen lässt und trotzdem nicht startet.

## Entscheidung
1. **Eine einzige Stelle:** Es bleibt bei der Verknüpfung im Autostart-Ordner, die auch das Setup anlegt. Tagstep merkt sich nichts daneben.
   Was die Einstellungen zeigen, wird jedes Mal neu gelesen, auch wenn man aus Windows in das Fenster zurückkommt.
2. **Der Starter liest und ändert** (`LernPilot.exe --autostart`, `--autostart-ein`, `--autostart-aus`, `Autostart.cs`), der Server ruft ihn
   dafür auf. So bestimmt derselbe Teil Ziel und Namen der Verknüpfung, der auch gestartet wird. Eine Verknüpfung zu einem anderen
   Programm zählt nicht als Autostart.
3. **Den Schalter von Windows liest Tagstep nur.** Ist der Autostart dort ausgeschaltet, steht das in den Einstellungen, mit dem Weg dorthin.
   Tagstep schaltet ihn nicht wieder ein: Wer etwas in Windows abstellt, soll sich darauf verlassen können. Gelesen wird
   `HKCU\…\Explorer\StartupApproved\StartupFolder`. Microsoft beschreibt den Aufbau des Werts nicht. Darum gilt nur das eine Bit, das „aus“
   bedeutet, und alles Unbekannte als „an“, wie bei einer Verknüpfung, die niemand angefasst hat.
4. **Ändern nur direkt am PC,** wie bei den Sicherungszielen. Andere Geräte sehen den Stand.
5. **Das Setup richtet sich danach:** Ein Update aus der App lässt den Autostart, wie er ist. Ein Setup von Hand zeigt den tatsächlichen
   Stand als Haken, und ohne Haken entfernt es die Verknüpfung. Die Deinstallation entfernt sie auch, wenn die App sie angelegt hat.

## Verworfen
- **Run-Schlüssel in der Registry** statt der Verknüpfung: gleiche Wirkung, aber zwei Wege nebeneinander, solange ältere Versionen
  installiert sind.
- **Geplante Aufgabe:** steht nicht in den Autostart-Einstellungen von Windows und ließe sich dort also nicht abschalten.

## Folgen
- Die Einstellung gibt es nur in der Windows-App. Der Start aus dem Quellcode behält seine Verknüpfung (`tools/windows/install.ps1`),
  Docker startet über seine eigene Regel.
- Geprüft in `tests/autostart.test.ts`, im Browser (`e2e/run.mjs`), auf einem Windows-Desktop (`tests/windows/windows-app.ps1`) und mit dem
  Setup in der Sandbox (`tools/package/sandbox/test-install.ps1`).
