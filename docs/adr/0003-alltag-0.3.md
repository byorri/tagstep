# ADR 0003: Entscheidungen für Version 0.3.0 (Alltag, Austausch, Lernen)

Status: angenommen, 15.12.2026 (umgesetzt in 0.3.0)

## Kontext

0.2.0 ist seit dem 15.12.2026 in Benutzung. Der Auftrag für 0.3.0 hatte folgende Punkte:

- dunkle Auswahllisten, neues Icon, Breite der Schreibspalte
- PDF und Markdown für Tag, Woche und Zeitraum
- Formatieren ohne KI
- ein zweites Sicherungsziel in der Oberfläche
- ein Wiederholmodus

Rahmenbedingungen:

- kein Rewrite, kein größeres Refactoring, die Optik bleibt
- Mitschriften werden niemals ungefragt verändert
- keine kostenpflichtigen oder externen Dienste ohne Freigabe

## Entscheidungen

1. **PDF über eine Druckansicht und den Browser, ohne PDF-Bibliothek.**
   - Unter `#/druck/<von>/<bis>` steht eine eigene Ansicht mit Druck-CSS und immer hellem Schema.
   - Sie nutzt `Blocks`/`Inlines` aus `DocView.tsx` (auch für die Karteikarten). Suche und Versionen haben weiter eigene, einfachere Darstellungen.
   - Der PDF-Knopf speichert zuerst den aktuellen Stand, die Druckansicht liest den Server-Stand.
   - „Als PDF speichern“ des Browsers liefert durchsuchbaren Text, scharfe Bilder und Code mit Umbruch.
   - Verworfen: serverseitiges PDF mit Puppeteer oder pdfkit. Das bringt eine schwere Abhängigkeit oder ein zweites Layout, das neben der App gepflegt werden müsste.
2. **Markdown-Export über den vorhandenen ZIP-Export mit Zeitraum.**
   - `GET /api/export.zip?von=&bis=` filtert die Tage, höchstens 366.
   - Mitgeliefert werden nur die Dateien, auf die diese Tage verweisen, auch über Links im Text.
   - Doppelte oder ungültige Angaben ergeben 400, nie einen Export aller Tage.
   - Kein zweites Exportformat.
3. **Code-Formatierung mit Prettier `standalone`, erst beim ersten Klick geladen.**
   - Formatiert wird nur auf Knopfdruck und nur der aktive Codeblock.
   - Kann Prettier den Code nicht parsen, bleibt er unverändert.
   - Das Formatieren ist ein eigener Rückgängig-Schritt (`closeHistory` aus `@tiptap/pm/history` davor und danach): Strg+Z nimmt nur das Formatieren zurück, nicht das kurz davor Getippte.
   - Ändert sich Text, Typ oder Sprache des Blocks, während Prettier lädt, wird nichts ersetzt.
   - Prettier führt keinen Code aus. Sprachen ohne Formatierer zeigen keinen Knopf.
   - Bewusst nicht umgesetzt wurde ein automatisches Aufräumen beim Einfügen oder einer Auswahl. Es würde Text ungefragt umdeuten, zum Beispiel „1. “ zur Liste.
   - **Einfügen deutet nichts um** (seit dem Review, war schon in 0.2.0 anders): BlockNote las eingefügten Klartext standardmäßig als Markdown, tiptap wandelte zusätzlich `**fett**` und Backticks in Formatierung. Jetzt `pasteHandler` mit `plainTextAsMarkdown: false` und `prioritizeMarkdownOverHTML: false` sowie `_tiptapOptions.enablePasteRules: ['link']`. Nur eine eingefügte Adresse wird weiter zum Link (Text unverändert). Screenshots, HTML und Code aus VS Code laufen wie bisher. `_tiptapOptions` ist eine interne Option von BlockNote; bei einem BlockNote-Update prüft der E2E-Schritt „Einfügen von Klartext“ das Verhalten.
4. **Breite pro Gerät** (Standard 56rem, Breit 80rem, Voll).
   - Gespeichert wird in `localStorage` wie das Farbschema, nicht auf dem Server.
   - Laptop und Handy brauchen verschiedene Werte.
5. **Wiederholmodus ohne Schemaänderung.**
   - Karten entstehen aus dem vorhandenen Blockindex:
     - eine Frage, deren Antwort eingerückt unter ihr steht
     - wahlweise Merksätze
   - Fragen ohne Antwort werden keine Karten, damit keine Antwort erfunden wird.
   - Bewertungen stehen als JSON in der Tabelle `settings`, Schlüssel `review_ratings`, je Block-ID.
   - Eine Wiederholung ändert weder den Tag noch dessen Revision. 0.2.0 ignoriert den Schlüssel, ein Rollback ist ohne Migration möglich.
   - Verworfen: eigene Tabelle und Spaced-Repetition-Algorithmus (SM-2). Das wäre mehr Aufwand, als für eine Umschulung mit wöchentlicher Wiederholung nötig ist; nachrüstbar.
6. **Zweites Sicherungsziel in den Einstellungen.**
   - Nur direkt am Server-PC änderbar (`isLocalDirect`, wie die Passwort-Einrichtung). Ein Handy oder ein Zugriff über Tailscale kann also nicht bestimmen, wohin der Server schreibt.
   - Ein neues Ziel wird geprüft:
     - der Pfad ist absolut und der Ordner existiert
     - er liegt außerhalb der LernPilot-Ordner, auch nach Auflösen von Verknüpfungen (`realpath`)
     - er ist leer oder enthält schon eine LernPilot-Sicherung (`LIESMICH.txt`), damit nie fremde Dateien überschrieben oder durch die Bereinigung gelöscht werden
     - ein Schreib- und Lesetest gelingt
   - Gespeichert wird es in `config.json`; die übrigen Schlüssel bleiben stehen.
   - SQLite schreibt nie ins Netz. Der geprüfte lokale Snapshot (`VACUUM INTO` und `integrity_check`) entsteht in jedem Lauf zuerst, unabhängig von den weiteren Zielen, und wird dann asynchron kopiert:
     - jede neu kopierte Datei wird gelesen und mit ihrer SHA-256 (ihrem Namen) verglichen, die Datenbank mit dem lokalen Snapshot; erst dann wird umbenannt und veröffentlicht
     - „Jetzt sichern“ prüft auch die schon vorhandenen Dateien und ersetzt beschädigte
     - bei einem Fehler gibt es einen zweiten Versuch nach 15 s
     - ein Lauf wartet auf ein Ziel höchstens 5 min (bei „Jetzt sichern“ 60 s) und meldet dann „antwortet zu langsam“; die Kopie läuft weiter und trägt ihr Ergebnis selbst ein, eine zweite in dasselbe Ziel startet erst danach
     - auch die Bereinigung alter Stände im Ziel ist asynchron, ein langsames oder fehlendes NAS hält den Server nicht an
     - beim Beenden bekommen offene Anfragen 5 s und die Sicherung 20 s
   - Jedes Ziel hat einen eigenen Zeitpunkt der letzten erfolgreichen Sicherung.
   - Liegt ein Ziel auf derselben Festplatte, wird es markiert.
   - Es wurde keine konkrete Freigabe eingerichtet und kein produktiver Speicherort geändert.

## Folgen

- Neue Abhängigkeit: `prettier` (MIT, nur im Browser und erst bei Bedarf geladen, rund 1 MB in eigenen Chunks).
- Neue Entwicklungsabhängigkeit: `@tiptap/pm` 3.35.2, exakt die Version, die BlockNote schon mitbringt (für `closeHistory`).
- Der Service Worker heißt jetzt `lp-shell-v2`. Wegen des neuen Icons fällt der alte Cache weg. Damit die App direkt nach dem Update auch offline startet, lädt der Service Worker bei der Installation die Seite und alle darin genannten Bundles vor. Nachgeladene Teile (Prettier) kommen erst bei erster Nutzung in den Cache.
- `runBackups` ist asynchron. Bewertungen zählen zum Fingerabdruck, eine reine Bewertungsänderung löst also eine Sicherung aus. Der Fingerabdruck wird nur gespeichert, wenn alle Ziele erfolgreich waren.
- Ein unabhängiges Review fand vor dem Release statt; Regressionstests zu den Befunden stehen in `tests/codex-0.3.test.ts`.
