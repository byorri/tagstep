# ADR 0015: Fehlerseite, Fehlerbericht und Sicherungshinweis

Stand 26.12.2026, für 0.7.0-beta.6. Entwürfe vom Owner am 25.12.2026, 22:09 UTC, abgenommen.

## Fehlerseite
Ein Anzeigefehler leerte bisher das ganze Fenster. Jetzt fällt nur der betroffene Bereich aus (`ErrorBoundary` um die Ansicht, eine zweite
um die ganze App), an seiner Stelle steht `ErrorView`.

- Sie benutzt die vorhandene Entwurfssicherung (`DaySync`, `drafts`, `syncOtherDrafts`) und baut keine zweite.
- Sie sagt getrennt, was **auf dem Server** liegt, was **nur auf diesem Gerät** (Browser-Speicher) und was **nur in diesem Fenster**.
  Gezeigt wird genau der Text, den der Server noch nicht hat. Ist dessen Stand unbekannt (offline geöffnet), steht das dort.
- Neu in `sync.ts`: `openDays`. Nimmt weder der Browser-Speicher noch der Server den Text an, bleibt der verlassene Tag im Fenster. Er wird
  weiter gesendet, beim nächsten Öffnen übernommen, und der Browser warnt vor dem Schließen. Vorher ging dieser Text beim Tageswechsel
  verloren.

## Fehlerbericht
- **Feste Liste statt Filter:** Der Server gibt unter `/api/report` nur Zahlen, Zeiten und Namen aus dem Programm heraus
  (`shared/report.ts`), die App setzt daraus und aus wenigen Angaben des Browsers den Text (`web/src/lib/report.ts`). Kein Protokoll, keine
  Fehlermeldung und kein Pfad wird übernommen und danach geschwärzt.
- Technische Fehler bestehen aus Zeit, Bereich, Art und Stelle (`shared/notedErrors.ts`). Beim Lesen wird jedes Feld auf seine Form geprüft,
  damit auch eine veränderte Datei nichts einschleust.
- Der gezeigte Text ist derselbe, der kopiert oder gespeichert wird. Tagstep sendet nichts.
- `tests/report.test.ts` legt ein Markierungswort in Mitschrift, Titel, Thema, Suche, Ordner, Passwort und Fehlermeldungen. Es darf nirgends
  auftauchen. Neue Angaben kommen zuerst in diesen Test.

## Sicherungshinweis
Neben dem Speicherstand, immer mit Symbol und Text. Die Sicherung auf dem Server wird sofort gemeldet, ein weiteres Ziel erst, wenn die
letzte gelungene Kopie älter als 24 Stunden ist (`web/src/lib/backupWarning.ts`). Sprachregel in der Oberfläche: **gespeichert** gilt für die
Mitschrift, **gesichert** für die Datensicherung.

## Grenzen
- Ist der Browser-Speicher voll **und** der Server nicht erreichbar, überlebt der Text das Schließen des Fensters nicht. Die Fehlerseite
  sagt das und bietet Kopieren und Speichern an.
- Fehler der Anzeige liegen im Browser des Geräts. Ein Bericht vom Handy enthält die Anzeigefehler des Laptops nicht.
