# ADR 0018: Vergessenes Passwort am Rechner ersetzen

Stand 27.12.2026, für 0.7.0-beta.10.

## Problem
Wer das Passwort vergisst, kommt bis 0.7.0-beta.8 nur mit einem neuen Datenordner und der letzten Sicherung wieder hinein. Das ist
umständlich, und was nach der Sicherung geschrieben wurde, fehlt. Gesucht ist ein Weg, der alle Daten erhält und den niemand aus der Ferne
nutzen kann, für die Windows-App, Docker und den Start aus dem Quellcode.

## Entscheidung
1. **Ein Programm auf dem Rechner, keine Route.** `scripts/passwort.ts` schreibt das neue Passwort selbst in die Datenbank, neben dem
   laufenden Server oder ohne ihn. Nachweis ist der Schreibzugriff auf die Dateien, nicht die Adresse einer Anfrage. Wer ihn hat, könnte den
   gespeicherten Hash auch von Hand ersetzen. Das Programm gibt also niemandem mehr Rechte, als er schon hat.
2. **Geprüft wird vor der Eingabe,** ohne etwas zu ändern: Die Datenbank ist da (sie wird nie angelegt), sie gehört unter Linux dem Benutzer
   des Aufrufs, das System öffnet sie zum Schreiben, und ihr Schema ist bekannt. Ein anderer Benutzer wird abgewiesen, auch root: SQLite
   legt neben der Datenbank Dateien an, die der Server sonst nicht mehr öffnen könnte.
3. **Eine Transaktion** ersetzt den Hash und löscht alle Sitzungen. Sonst ändert sich keine Zeile und keine Datei. Danach liest das Programm
   die Datenbank neu und prüft das Passwort. Es migriert nicht, das bleibt Sache des Servers mit seiner Sicherung davor.
4. **Das Passwort kommt nur über die Eingabe:** im Terminal zweimal und unsichtbar, vom Starter mit `--stdin`. Angaben im Aufruf lehnt das
   Programm ab, weil sie in der Prozessliste und im Verlauf des Terminals stünden. Umgebungsvariablen und Protokoll enthalten es nie.
5. **Windows-App:** Ein Fenster des Starters (`PasswordDialog.cs`) nimmt das Passwort entgegen, geöffnet über das Symbol im Infobereich
   oder über „Passwort vergessen?“ auf der Anmeldeseite. Dafür gibt es `POST /api/password/window`. Die Route nimmt kein Passwort an, gilt
   nur für Anfragen direkt am PC, höchstens zehnmal in 15 Minuten, und gibt dem Starter eine Zeile weiter (`LERNPILOT_PASSWORT`). Das
   Schlimmste, was eine fremde Anfrage damit erreicht, ist ein Fenster, das der Benutzer schließt.
6. **Andere Geräte zeigen nur, wo es geht.** `/api/session` nennt dafür die Betriebsart (Windows-App, Docker, Quellcode).
7. **Zeitpunkt und Herkunft** stehen hinter dem Hash im selben Wert. Ältere Versionen lesen nur den Hash, der Rückweg bleibt also offen, und
   eine Wiederherstellung nimmt beides mit dem Passwort mit. Die Einstellungen zeigen, wenn am Rechner zurückgesetzt wurde.
8. **Die Wartezeit nach Fehlversuchen zählt je Passwort.** Sonst wäre das neue nach zehn falschen Versuchen mit dem alten 15 Minuten
   gesperrt. Das Raten bleibt gebremst (ADR 0022).

## Verworfen
- **Zurücksetzen über eine Route,** auch nur für diesen PC: Der Server sieht an einer Anfrage nicht, welcher Benutzer sie stellt.
- **Windows-PIN oder Windows Hello** zusätzlich abfragen: nicht auf jedem PC eingerichtet. Wer am angemeldeten Konto sitzt, erreicht die
  Dateien auch ohne.
- **Sicherheitsfragen, E-Mail, externe Dienste, Wiederherstellungsschlüssel:** weitere Geheimnisse, die man verlieren oder erraten kann,
  ohne Gewinn gegenüber dem Zugriff auf die Dateien.
- **Automatische Anmeldung danach:** Die Anmeldung mit dem neuen Passwort zeigt gleich, dass es gilt.

## Docker
`docker exec` geht nur bei laufendem Container. Ist er gestoppt, startet `docker compose run --rm` einen zweiten, kurzlebigen auf demselben
Volume, ohne Compose `docker run --volumes-from`. Beides steht in der [Anleitung](../../INSTALLATION-DOCKER.md#passwort-vergessen).

## Folgen
- Wer das Windows-Konto oder Docker auf dem Rechner bedienen darf, kann das Passwort ersetzen. Das ist gewollt: Er kommt auch ohne das
  Passwort an die Dateien, die unverschlüsselt sind.
- Der Weg von Hand (neuer Datenordner, letzte Sicherung) bleibt als Notfalllösung dokumentiert.
- Geprüft in `tests/passwort.test.ts`, im Browser (`e2e/run.mjs`), im Container (`docker/test-docker.sh`) und auf einem echten
  Windows-Desktop (`tests/windows/windows-app.ps1`).
