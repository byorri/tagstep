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
| 18 | `server/routes/session.ts:75`, `POST /api/login` | Fehlalarm. Die Bremse gibt es (`LoginLimiter`), CodeQL erkennt sie nicht. Gemessen: zehnmal 401, danach 429. Test: `tests/api.test.ts`, „meldet mit Passwort an und bremst Rateversuche“. **Überholt:** Gemessen war nur mit einer Adresse, siehe 38. |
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

## 0.7.0-beta.6, 26.12.2026: 5 neue Funde

| Ergebnis | Anzahl | Nummern |
| --- | --- | --- |
| Verbessert: Aufrufe begrenzt | 1 | 29, seit der Korrektur 34 |
| Test- und Prüfskripte, einzeln geschlossen | 4 | 30–33 |

### Verbessert: `GET /api/report` (29, seit der Korrektur 34)

`js/missing-rate-limiting`, `server/routes/report.ts`. Die Route liefert die Angaben des Servers für den Fehlerbericht. Sie ist nur mit
Anmeldung erreichbar (gemessen: sonst 401), liest nur und prüft kein Geheimnis. Das allein sagt nichts darüber, was viele
gleichzeitige Aufrufe bewirken, denn die Datenbank arbeitet im einzigen Hauptthread des Servers.

**Gemessen** an einer eigenen Testinstanz mit erfundenen Daten: 660 Tage, 5280 Versionen, 52 800 Blöcke, 4040 Bilder, Datenbank 278 MB.
Während der Last hat jemand ohne Pause gespeichert, Tage geöffnet und gesucht. Mittlere Dauer in Millisekunden:

| Gleichzeitige Verbindungen zu `/api/report` | Speichern vorher | Speichern jetzt | Tag öffnen vorher | Tag öffnen jetzt |
| --- | --- | --- | --- | --- |
| keine | 56 | 55 | 2 | 2 |
| 10 | 61 | 55 | 8 | 3 |
| 50 | 84 | 61 | 32 | 8 |
| 200 | 207 | 83 | 147 | 27 |

Kein Speichern wurde abgelehnt, kein Text ging verloren. Spürbar langsamer wurde es trotzdem.

**Korrektur:** höchstens 30 Abrufe je Minute und Gerät, danach 429. Es ist dieselbe Bremse wie bei der Anmeldung (`LoginLimiter`). Der
Fehlerbericht ruft die Route einmal auf, wenn man ihn öffnet, in der normalen Nutzung fällt die Grenze also nicht auf. Abgelehnte Aufrufe
zählen nicht mit. Geräte, die über denselben Reverse-Proxy kommen, teilen sich die Grenze. Test: `tests/report.test.ts`, „höchstens 30
Abrufe je Minute und Gerät“.

**Was bleibt:** Auch eine Ablehnung kostet den Server etwas Zeit, die Werte mit 200 Verbindungen liegen deshalb über denen ohne Last.
CodeQL erkennt die eigene Bremse nicht und meldet die Stelle weiter, wie bei 18 und 28, seit der Korrektur unter der Nummer 34.

### Test- und Prüfskripte (30–33)

Keine der Dateien ist in einem Paket enthalten. Für alle vier geprüft:

- **CI:** Die Arbeitsabläufe haben nur Leserechte auf den Quellcode, es gibt keine Secrets, keine eigenen Runner, und fremde Pull Requests
  brauchen eine Freigabe. Den Prüfwert liefert nie jemand von außen.
- **Build:** Der Paketbau nimmt nur festgelegte Ordner aus dem Commit und ruft keine der Dateien auf.
- **Schlüssel:** Keine der Dateien liest Schlüssel oder Zugangsdaten, das Signieren benutzt sie nicht.

| Nr. | Regel und Stelle | Einschätzung |
| --- | --- | --- |
| 30 | `js/incomplete-multi-character-sanitization`, `tests/about.test.ts:19` | Entfernt die Auszeichnung aus selbst erzeugtem HTML, um den sichtbaren Text eines Links zu vergleichen. Das Ergebnis wird nie angezeigt. |
| 31 | `js/regex-injection`, `e2e/layout.mjs:22` | Das Suchmuster gibt an, wer das Skript auf dem eigenen Rechner startet. Läuft nicht in der CI. Seit 0.7.0-beta.8 noch einmal gemeldet, als 37, weil sich die Datei geändert hatte. In 0.7.0-beta.10 behoben: einfacher Textvergleich statt Suchmuster. |
| 32 | `js/unvalidated-dynamic-method-call`, `tools/package/sandbox/fenster.mjs:37` | Läuft nur in der Windows-Sandbox ohne Netzwerk, die Paketordner sind dort schreibgeschützt. Die Nummer kommt vom eigenen Testbrowser und wird in einer `Map` nachgeschlagen. Darin stehen nur eigene Funktionen, eine unbekannte Nummer bewirkt nichts. |
| 33 | `js/unvalidated-dynamic-method-call`, `e2e/run.mjs:2882` | Dieselbe Funktion wie 32, im Browsertest. Läuft in der CI mit dem dort gestarteten Browser. |

## 0.7.0-beta.10, 28.12.2026: 38 bis 42

Beide Meldungen erschienen nach dem Merge auf `main`, weil sich `server/routes/session.ts` geändert hatte. Es sind dieselben Stellen wie 18
und 28: `js/missing-rate-limiting` bei der Anmeldung und beim Ändern des Passworts. 18 und 28 waren als Fehlalarm geschlossen, weil es
eine Bremse gibt, die CodeQL nicht erkennt. Bei der erneuten Durchsicht haben wir den Geltungsbereich dieser Bremse und die Serverlast
gemessen, statt die alte Begründung zu übernehmen. **Sie war falsch:** Die Bremse zählte je Absenderadresse und ließ sich mit wechselnden
Adressen umgehen. Die Veröffentlichung von 0.7.0-beta.9 wurde deshalb angehalten.

| Nr. | Stelle | Befund | Ergebnis |
| --- | --- | --- | --- |
| 38 | `POST /api/login` | **Echte Schwachstelle.** Ohne Anmeldung erreichbar. Ein Programm auf demselben PC, auch aus einem anderen Konto, sendet aus 127.0.0.0/8 und hatte je Adresse zehn neue Versuche. Gemessen unter Linux: 300 Versuche von 30 Adressen in 12 Sekunden, keiner abgewiesen; unter Windows 100 in 4 Sekunden. Umgekehrt sperrten zehn Versuche alle Geräte hinter derselben Adresse aus. | Behoben, [ADR 0022](adr/0022-passwort-raten.md) |
| 39 | `POST /api/password` | **Dieselbe Ursache, geringeres Risiko.** Nur mit gültiger Sitzung erreichbar (gemessen: sonst 401). Wer eine offene Sitzung hat, liest und ändert die Einträge ohnehin, konnte so aber zusätzlich das Passwort erraten und den Besitzer aussperren. `/api/restore/apply` und `/api/restore/undo` fragten das Passwort mit derselben Bremse ab, sie sind nicht gemeldet. | Behoben, dieselbe Korrektur für alle vier Stellen |

**Geltungsbereich nach der Korrektur** (gemessen an einer Testinstanz unter Linux, die ersten beiden Zeilen auch unter Windows):

| Wer rät | Ergebnis |
| --- | --- |
| Eine Adresse, 15 Versuche | 10 × 401, 5 × 429 |
| Je 10 Versuche von 30 weiteren Adressen, danach | 300 × 429 |
| 100 gleichzeitige Verbindungen von 100 Adressen | 10 × 401, 90 × 429 |
| Bekanntes Gerät während eines Angriffs | meldet sich an, ändert das Passwort, stellt wieder her |
| Eine Sitzung, Anmelden, Ändern und Wiederherstellen gemischt | zusammen zehn Versuche |

**Serverlast:** Jeder geprüfte Versuch rechnet rund 45 ms im einzigen Hauptthread. Während der Last hat jemand ohne Pause einen Tag geöffnet.
Mittlere Dauer in Millisekunden, unter Linux und auf einem kleinen Windows-PC mit zwei Kernen:

| Last ohne Pause | Linux vorher | Linux jetzt | Windows vorher | Windows jetzt |
| --- | --- | --- | --- | --- |
| keine | 2 | 2 | 2 | 2 |
| Anmelden, 50 Verbindungen, eine Adresse | 7 | 9 | 47 | 54 |
| Anmelden, 200 Verbindungen, eine Adresse | 22 | 23 | 187 | 225 |
| Anmelden, 10 Verbindungen, wechselnde Adressen | 342 | 2 | 383 | 10 |
| Anmelden, 50 Verbindungen, wechselnde Adressen | 1735 | 7 | 1965 | 38 |
| Anfragen mit 4 MB, 5 Verbindungen | 36 | 32 | 26 | 47 |

**Was bleibt:** Unbekannte Geräte haben zusammen höchstens 960 Versuche am Tag. Auch eine Ablehnung kostet etwas Zeit, und gegen eine
Überlastung der Leitung oder des Rechners schützt Tagstep nicht. Beides steht mit den weiteren Grenzen in ADR 0022.

Tests: `tests/password-guard.test.ts`. Ohne die Korrektur schlagen 16 der 19 fehl. CodeQL kennt nur Bibliotheken zur Begrenzung und meldet
beide Stellen weiter. Geschlossen werden sie erst mit der Korrektur auf `main`, einzeln und mit Verweis auf diesen Abschnitt.

### Am Pull Request mit der Korrektur: 40 bis 42

Der geänderte Code löste dieselbe Regel, `js/missing-rate-limiting`, noch dreimal aus. Alle drei sind einzeln am Release-Commit `727d017`
geprüft, die Messungen von 38 und 39 gelten für genau diesen Code.

| Nr. | Stelle | Befund |
| --- | --- | --- |
| 40 | `server/app.ts:135`, `app.addHook('onClose', …)` | **Fehlalarm.** Das ist keine Route. Der Aufruf löscht beim Beenden des Servers den Anmeldecode aus dem Datenordner. Gemessen: 300 Anmeldeversuche und 960 weitere Anfragen mit sechs Methoden an acht Adressen lösten ihn kein einziges Mal aus, das Beenden genau einmal. |
| 41 | `server/routes/session.ts:89`, `POST /api/login` | **Behoben, dieselbe Stelle wie 38.** Die Route fragt als Erstes `PasswordGuard.verify`. Gemessen mit einer neuen Adresse je Versuch: 300 Versuche, 10 geprüft, 290 abgewiesen; am installierten Windows-Paket 100 Versuche, 10 geprüft, 90 abgewiesen. |
| 42 | `server/routes/session.ts:101`, `POST /api/password` | **Behoben, dieselbe Stelle wie 39.** Nur mit gültiger Sitzung erreichbar, sonst 401. Anmelden, Ändern und Wiederherstellen teilen sich je Zähler zehn Versuche. Eine kopierte Sitzung führt zu einem einzigen Zähler. Wer auch das ältere Gerätecookie desselben Geräts hat, kommt auf zwei, gemessen 20 geprüfte Versuche in 15 Minuten und keinen weiteren. |

**Serverlast bei 41 und 42**, am Release-Code unter Linux gemessen, wieder mit einem Tag, der während der Last geöffnet wird: Anmelden mit
50 Verbindungen und wechselnden Adressen 4 ms, Passwort ändern mit Sitzung und 50 Verbindungen 5 ms, ohne Last 2 ms (mittlere Dauer). Geprüft
wurden jeweils höchstens zehn Passwörter, alles andere wurde abgewiesen. Für das Ändern des Passworts gibt es unter Windows keinen eigenen
Messwert, die Ablehnung läuft durch denselben Code wie beim Anmelden (Tabelle oben). Was bleibt, steht unter 38 und 39.
