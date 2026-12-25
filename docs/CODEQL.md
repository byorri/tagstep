# Durchsicht der CodeQL-Funde

CodeQL prüft bei jedem Pull Request und jede Woche den ganzen Quellcode. Hier steht zu jedem Fund, den wir geschlossen haben,
ohne den Code dafür zu ändern, warum. Die Nummern sind die der Warnungen unter *Security → Code scanning* (nur für Betreuer
sichtbar), die Zeilen die des geprüften Stands 8ab06d6.

## Lauf vom 25.12.2026: 27 Funde

| Ergebnis | Anzahl | Nummern |
| --- | --- | --- |
| Schwachstelle, behoben | 2 Funde, eine Ursache | 1, 14 |
| Verbessert: Passwort-Bremse ergänzt, Suchmuster vereinfacht | 2 | 19, 27 |
| Beabsichtigt: die Person am Server-PC wählt den Ordner | 7 | 2–8 |
| Beabsichtigt: keine Begrenzung der Aufrufe nötig | 6 | 17, 20–24 |
| Fehlalarm | 10 | 9–13, 15, 16, 18, 25, 26 |

„Gemessen“ heißt: mit einer Instanz mit leerem Datenordner ausprobiert. Die genannten Tests laufen bei jedem Pull Request.

### Behoben und verbessert

| Nr. | Regel und Stelle | Was war | Korrektur |
| --- | --- | --- | --- |
| 1 | `js/path-injection`, `server/backupCheck.ts:195` | Der Name eines Sicherungsstands aus `/api/restore/check` durfte hinter `-vor-` beliebige Zeichen enthalten, auch `/` und `\`. Eine angemeldete Person konnte so eine `.sqlite`-Datei außerhalb des Sicherungsordners prüfen und mit dem Passwort einspielen. | Der Name wird nur noch mit der Liste des Sicherungsordners verglichen und nie Teil eines Pfads. Test: `tests/restore-live.test.ts`, „nimmt als Sicherungsstand nur einen Namen an …“ |
| 14 | `js/path-injection`, `server/restore.ts:217` | Dieselbe Ursache, eine Stelle später: die Arbeitskopie dieser Datei. | Durch die Korrektur zu 1 |
| 19 | `js/missing-rate-limiting`, `server/routes/session.ts:94` (`/api/password`) | Nur mit Anmeldung erreichbar (gemessen: sonst 401). In einer offenen Sitzung ließ sich das Passwort dort aber beliebig oft raten, ebenso beim Wiederherstellen. | Dieselbe Bremse wie bei der Anmeldung: nach zehn Fehlversuchen 15 Minuten Pause. Test: „bremst das Raten des Passworts auch in einer angemeldeten Sitzung“. CodeQL erkennt die eigene Bremse (`LoginLimiter`) nicht und meldet die Stelle weiter, seit der Korrektur unter der Nummer 28. |
| 27 | `js/incomplete-sanitization`, `tools/release/freigeben.mjs:54` | Ein Suchmuster aus einem Dateinamen, in dem nur Punkte maskiert waren. Der Name kommt aus dem eigenen Paketbau, kein Risiko. | Einfacher Textvergleich statt Suchmuster |

### Beabsichtigt: Ordner für zusätzliche Sicherungen

Unter *Einstellungen → Daten und Sicherung* gibt man einen Ordner an, in den Tagstep zusätzlich sichert. Dass ein Pfad aus der
Anfrage ins Dateisystem führt, ist hier die Funktion. Alle sieben Stellen liegen in `checkBackupTarget`, das nur
`POST /api/backups/targets` aufruft. Vorher prüft der Server Anmeldung und Herkunft und lässt nur einen Browser direkt am
Server-PC zu, der ohnehin an diese Ordner kommt. Gemessen: ohne Anmeldung 401, von einem anderen Gerät 403, der eigene
Datenordner 400. Test: `tests/backup-targets.test.ts`, „lehnt ungeeignete Ziele ab und erlaubt Änderungen nur direkt am
Server-PC“.

| Nr. | Stelle in `server/backupTargets.ts` | Was dort geschieht | Warum es in Ordnung ist |
| --- | --- | --- | --- |
| 2 | Zeile 18, `realpath` | löst Verknüpfungen auf | Teil der Prüfung: So wird der Daten- oder Programmordner auch hinter einer Verknüpfung erkannt und abgelehnt. |
| 3 | Zeile 38, `stat` | prüft, ob es den Ordner gibt | Liest nur, ob es ein Ordner ist. Angelegt wird nichts. |
| 4 | Zeile 52, `readdir` | sieht nach, ob der Ordner leer ist | Schützt fremde Dateien: Nur ein leerer Ordner oder eine vorhandene Sicherung wird angenommen. Die Namen werden nicht zurückgegeben. |
| 5 | Zeile 54, `readFile` | liest `LIESMICH.txt` | Fester Dateiname. Verglichen werden die ersten 19 Zeichen, der Inhalt wird nicht zurückgegeben. |
| 6 | Zeile 64, `writeFile` | schreibt eine Testdatei | Erst nach allen Prüfungen, mit eigenem Zufallsnamen und Zufallsinhalt. Überschreibt deshalb nichts. |
| 7 | Zeile 65, `readFile` | liest diese Testdatei zurück | Nur die eben geschriebene Datei |
| 8 | Zeile 69, `rm` | löscht diese Testdatei | Nur die eben geschriebene Datei, ohne `recursive` |

### Fehlalarm: Namen von Bildern und Anhängen

`parseFileName` lässt nur `^[a-f0-9]{64}\.(png|jpg|jpeg|gif|webp|pdf)$` durch. Darin kann weder `/` noch `\`, `..` oder ein
Laufwerk stehen, der Pfad bleibt also immer im Ordner `files`. CodeQL sieht nicht, dass das Ergebnis dieser Prüfung über den
weiteren Weg entscheidet, weil sie in einer eigenen Funktion steht. Gemessen mit sieben Varianten (`..%2F`, `..%5C`, `%2E%2E%2F`,
angehängter Pfad, Nullzeichen, Laufwerk, Großbuchstaben): Lesen immer 404, Schreiben immer 400, keine Datei angelegt. Test:
`tests/api.test.ts`, Zugriff auf `/files/..%2F..%2Flernpilot.db`.

| Nr. | Stelle | Was dort geschieht | Schutz davor |
| --- | --- | --- | --- |
| 9 | `server/files.ts:71`, `existsSync` | Gibt es die Datei schon? | `parseFileName`, und der Name muss die SHA-256-Prüfsumme des gesendeten Inhalts sein |
| 10 | `server/files.ts:71`, `statSync` | Ist sie vollständig? | wie 9 |
| 11 | `server/files.ts:73`, `writeFileSync` | schreibt eine Zwischendatei | wie 9, dazu ein eigener Zufallsteil im Namen |
| 12 | `server/files.ts:74`, `renameSync` (Quelle) | benennt die Zwischendatei um | wie 11 |
| 13 | `server/files.ts:74`, `renameSync` (Ziel) | gibt ihr den endgültigen Namen | wie 9 |
| 15 | `server/routes/files.ts:21`, `existsSync` | Gibt es das Bild? | `parseFileName` am Anfang der Route, sonst 404 |
| 16 | `server/routes/files.ts:26`, `readFileSync` | liefert das Bild aus | wie 15 |

### Aufrufe ohne Begrenzung

CodeQL meldet jede Route, die auf Datenbank oder Dateien zugreift und keine bekannte Bibliothek zur Begrenzung nutzt. Tagstep ist
für eine Person gedacht. Außer der Anmeldung selbst sind alle gemeldeten Routen nur mit Anmeldung erreichbar (gemessen: sonst
401), und keine davon prüft ein Geheimnis, das sich erraten ließe. Eine angemeldete Person kann ihren eigenen Server
verlangsamen, das ist hingenommen.

| Nr. | Stelle | Einschätzung |
| --- | --- | --- |
| 17 | `server/routes/files.ts:17`, `GET /files/:name` | Beabsichtigt. Eine Tagesansicht lädt viele Bilder auf einmal, eine Begrenzung würde die Anzeige stören. |
| 18 | `server/routes/session.ts:75`, `POST /api/login` | Fehlalarm. Die Bremse gibt es (`LoginLimiter`), CodeQL erkennt sie nicht. Gemessen: zehnmal 401, danach 429. Test: `tests/api.test.ts`, „meldet mit Passwort an und bremst Rateversuche“ |
| 20 | `server/routes/updates.ts:40`, `connect/cancel` | Beabsichtigt. Bricht die eigene GitHub-Anmeldung ab. |
| 21 | `server/routes/updates.ts:41`, `disconnect` | Beabsichtigt. Trennt die eigene GitHub-Verbindung, ein zweiter Aufruf ändert nichts mehr. |
| 22 | `server/routes/updates.ts:42`, `dismiss` | Beabsichtigt. Blendet eine Meldung aus. |
| 23 | `server/routes/updates.ts:69`, `PUT /api/updates/setup` | Beabsichtigt. Nur direkt am Server-PC (gemessen: von einem anderen Gerät 403), höchstens 512 MB, und die Datei bleibt nur, wenn ihre Prüfsumme zur signierten Beschreibung passt. |
| 24 | `server/routes/restore.ts:125`, `GET /api/restore/sources` | Beabsichtigt. Listet die eigenen Sicherungen auf. Das Ergebnis jeder Prüfung wird gemerkt, wiederholte Aufrufe lesen die Sicherungen nicht erneut. |

### Fehlalarm: Tests

| Nr. | Stelle | Einschätzung |
| --- | --- | --- |
| 25 | `tests/codeKeys.test.ts:7` | `replace('\|', '')` soll genau das eine Zeichen entfernen, das im Testtext den Cursor markiert. Es wird nichts bereinigt, und der Test gehört nicht zur App. |
| 26 | `tests/codeKeys.test.ts:111` | wie 25 |
