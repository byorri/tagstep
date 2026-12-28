# ADR 0004: Unterrichtsfunktionen 0.4 und Vorbereitung einer geschlossenen Beta

Status: angenommen, 15.12.2026 (umgesetzt in 0.4.0)

## Kontext

Auftrag vom 15.12.2026: Browserfehler beheben, Qualität prüfen, dann die Unterrichtsfunktionen mit dem größten Nutzen. Die Beta wird nur analysiert, nicht verteilt. Rahmen:

- kein Rewrite, Designsprache, Icon und Farben bleiben
- keine KI-Dienste, keine kostenpflichtigen oder weitreichend lizenzierten Abhängigkeiten ohne Rücksprache
- Mitschriften bleiben unverändert und lesbar, auch alte

## Entscheidungen

### 1. Patch 0.3.1 getrennt von 0.4

Der Service-Worker-Fehler hat eine echte Folge: Die Offline-Kopie der Startseite wurde nie aktualisiert. Deshalb wurde er mit den Meta-Tags vorab als 0.3.1 behoben. 0.4 baut darauf auf.

Die E2E-Suite prüft seitdem die Konsole von Seite und Service Worker sowie die DevTools-Issues über das Chrome DevTools Protocol. Playwright allein meldet unbehandelte Fehler im Service Worker nicht.

### 2. Programmiersprachen: Auswahl auf dem Server, Technik unverändert

**Entschieden:** In der Auswahl eines Codeblocks stehen HTML, CSS, JavaScript und Klartext. Weitere Sprachen schaltet man in den Einstellungen dazu, dazu kommt eine Sprache für neue Blöcke. Die Einstellung liegt in `settings` (für alle Geräte gleich), mit Kopie im `localStorage` für den Offline-Start. Sie zählt zum Fingerabdruck der Sicherung.

**Unverändert:**
- Hervorhebung, VS-Code-Einfügen und der gespeicherte Wert kennen weiter alle 48 Sprachen.
- Ein Block mit einer ausgeschalteten Sprache zeigt und behält sie.

**Bekannte Grenze:** BlockNote liest eine einzige Sprachliste für alle Codeblöcke. Öffnet man einen Tag mit einem Block in einer ausgeschalteten Sprache, steht diese Sprache bis zum nächsten Laden der Einstellungen auch in der Auswahl anderer Blöcke. Eine Liste pro Block ginge nur über BlockNote-Interna; der Nutzen rechtfertigt das nicht.

**Verworfen:** „zuletzt verwendet“ als eigene Liste. Bei drei bis fünf eingeschalteten Sprachen bringt das nichts.

### 3. Wiedervorlage im Fragenblock selbst

**Entschieden:** Eine Frage bekommt das Feld `wiedervorlage` (Datum oder leer) als Eigenschaft ihres Blocks. Versionen, Sicherung, Konflikte, Offline-Entwürfe und Export decken es damit ohne eigene Tabelle ab.

**Standard:** Eine neue Frage erscheint am nächsten Unterrichtstag wieder, also Montag bis Freitag ohne gesetzlichen Feiertag in NRW (`nextLessonDay`, gemeinsamer Kalendercode). Ferien und Krankheit kennt LernPilot nicht. Deshalb bleibt eine Frage fällig, bis sie geklärt ist. Ein verpasster Tag lässt also nichts verschwinden.

**Oberfläche:**
- Liste „Zum Nachfragen“ (die älteste zuerst) mit „Auf nächsten Unterrichtstag“ und „Als geklärt markieren“
- ein Hinweis nur auf der Seite von heute
- Fragen mit Antwort sind schon Lernkarten (seit 0.3)

**Verknüpfung:** Die Frage steht unter der Stelle, zu der sie gehört. „Frage“ fügt sie unter dem aktuellen Block ein. Verschieben, Ändern und Löschen folgen dem Text, weil die Frage im Text steht. Eine gelöschte Frage ist in den Versionen des Tages wiederherstellbar.

**Speichern aus der Liste:** Verschieben und „geklärt“ schreiben eine neue Revision des Tages und legen davor eine Versionskopie an, nach derselben Regel wie beim normalen Speichern (höchstens eine pro 10 Minuten). Ist der Tag zugleich in einem Editor mit ungesendeten Änderungen offen, gilt der Konfliktweg von 0.3: Der Entwurf wird zur Konfliktkopie, nichts geht verloren, aber man führt von Hand zusammen. Das ist der Preis dafür, dass der Termin im Dokument steht; im Unterricht ist dieselbe Seite selten gleichzeitig offen.

**Gültige Werte:** Ein Termin ist ein echtes Kalenderdatum oder leer. Der Server macht aus allem anderen im Dokument „kein Datum“; Index und Export prüfen mit demselben `isIsoDate`.

**Welcher Tag ist heute:** Die Liste und der Hinweis fragen den Server (Europe/Berlin), „Auf nächsten Unterrichtstag“ rechnet im Browser. Auf einem Gerät in einer anderen Zeitzone können beide um einen Tag auseinanderliegen. Bewusst nicht behoben: LernPilot wird in Deutschland benutzt, und ein Offline-Fallback für einen Servertag wäre mehr Code als das Problem.

**Artwechsel:** Wird eine Frage zu einem anderen Merker, bleibt `wiedervorlage` im Block stehen, zählt aber nicht mehr (der Index liest es nur bei Fragen). Wird daraus wieder eine Frage, bekommt sie einen neuen Termin, den nächsten Unterrichtstag. (Seit 0.7.0-beta.9 behält sie einen Termin, der noch in der Zukunft liegt, siehe ADR 0021.)

**Verworfen:** eine eigene Fragentabelle mit Verweis auf eine Block-ID. Sie bräuchte Abgleich bei jedem Speichern und Regeln für verwaiste Verweise. Sie kann offline nicht konsistent bleiben.

**Schema 2:**
- Der Suchindex bekommt die Spalte `due`.
- Ein Migrationsschritt darf jetzt eine Funktion sein. Er baut den Index aus den gespeicherten Tagen neu auf, die Tage selbst bleiben unverändert.
- Geprüft im Test und an einer Kopie der Entwicklungsdaten: 12 ms, Tage und Versionen gleich.

**Folge:** 0.3.x startet mit einer Datenbank von Schema 2 nicht mehr („Datenbank ist neuer“). Ein Rollback nach 0.4 braucht die Datensicherung von vor dem Update, wie im Update-Ablauf vorgesehen. Sicherungen aus 0.3 lassen sich in 0.4 wiederherstellen; der nächste Start migriert sie.

### 4. Code-Editor: BlockNote-Codeblock mit eigener Tastenschicht, kein eingebetteter Editor

Geprüft wurde CodeMirror 6 als Editor im Codeblock (MIT, offline-fähig, Emmet-Erweiterung vorhanden).

**Dagegen sprachen:**
- Ein eigener NodeView würde zwei Undo-Verläufe, zwei Auswahlen und eigenes Kopieren und Einfügen bedeuten.
- Das VS-Code-Einfügen mit Sprache, Formatieren, Suche, Export und Druck lesen heute den BlockNote-Inhalt und müssten angepasst werden.
- Zusätzlich etwa 150 bis 300 kB; das Risiko bei Konflikten und Offline-Entwürfen steigt.

**Entschieden:**
- Tab erweitert in HTML-, CSS-, SCSS- und Less-Blöcken eine Emmet-Abkürzung. Erweitert werden nur echte Elementnamen, Emmet-Snippets und bekannte Eigenschaften. Unbekanntes wird nicht geraten: Tab rückt dann wie bisher ein.
- `Selektor Eigenschaft: Wert[; …]` wird zu einer Regel, außerhalb von Regeln und nur, wenn jede Eigenschaft bekannt ist.
- Enter übernimmt die Einrückung und rückt nach `{ ( [` oder einem öffnenden Tag ein.
- Beides läuft vor BlockNote, nur für Tasten im Text selbst (nicht in der Sprachauswahl oder anderen Bedienelementen des Blocks). Eine Erweiterung ist ein eigener Schritt im Verlauf (`closeHistory` davor und danach): Strg+Z nimmt weder das Tippen davor noch danach mit.
- Kommentare und Strings zählen bei der Frage „innerhalb einer Regel?“ nicht mit; in einem offenen Kommentar wird nichts erweitert. Zeilen über 300 Zeichen werden nicht nach einer Abkürzung durchsucht.

**Wahrscheinlichste Bruchstelle bei BlockNote-Updates:** der Knotenname `codeBlock`, die Positionsrechnung im Block und die Reihenfolge der Tastenbehandlung. Der E2E-Schritt „Codeblock: Emmet …“ prüft das im echten Editor, einschließlich Undo und Enter in der Sprachauswahl.

**Abhängigkeit:** `emmet` 2.4.11, MIT. Plus 28 kB gzip im Haupt-Bundle. Die Typen löst `tsconfig.json` über `paths` auf, weil das `exports`-Feld des Pakets sie nicht nennt.

**Bewusst nicht umgesetzt:**
- Automatisches Schließen von Klammern und Anführungszeichen: Es stört beim Abtippen von Tafelbildern und bei deutschen Anführungszeichen.
- Zeilennummern: später als CSS-Zähler machbar, wenn gewünscht.
- Syntaxprüfung beim Tippen: Fehler meldet das Formatieren mit Prettier, ohne etwas zu ändern.
- Autovervollständigung von CSS-Werten.

Neu bewerten, wenn diese Punkte im Unterricht fehlen.

### 5. Mehrspaltiges Layout

`@blocknote/xl-multi-column` steht unter „GPL-3.0 OR PROPRIETARY“. Die kommerzielle Lizenz gibt es nur mit dem kostenpflichtigen BlockNote-Business-Abo. Für die private Nutzung ist GPL unproblematisch. Für eine Beta, also eine Weitergabe, müsste LernPilot unter einer GPL-kompatiblen Lizenz mit Quelltext weitergegeben werden. Deshalb ist nichts eingebaut. Die Optionen stehen im Bericht vom 15.12.2026.

**Stand 16.12.2026:** Die XL-Lizenz ist ausgeschlossen. BlockNote 0.58 bringt im Kern (MPL-2.0) Layout-Blöcke mit (`layoutOnly`, `renderFrame`). Darauf baut ein Prototyp mit zwei eigenen Blöcken auf: `columnList` und `column`, CSS Grid, ziehbare Breite, auf dem Handy gestapelt. Er ist nicht in 0.4 enthalten.

**Stand 16.12.2026, später:** Die Weiterentwicklung auf dieser Grundlage ist beschlossen, als eigene Erweiterung nach 0.4.0 mit Dokumentformat 3, Migration, Schutz vor alten Clients und verlustarmem Rückweg.

### 6. Bildannotationen: eigene SVG-Ebene, kein Zeichenframework

**Ausgeschlossen:**
- tldraw: eigene Lizenz mit Lizenzschlüssel für die Produktion
- marker.js: Linkware oder kommerziell

**Möglich, aber unnötig groß:** Konva und Fabric (MIT).

**Vorgeschlagen:**
- Eine SVG-Ebene über dem Bild. Formen werden als Liste in einer Eigenschaft des Bildblocks gespeichert, mit Koordinaten relativ zur Bildgröße (0 bis 1). Das Original bleibt unverändert.
- PDF und Ansicht zeichnen dieselbe Ebene. Der Markdown-Export legt auf Wunsch ein zusammengesetztes Bild daneben.
- Freihand bei Bedarf mit `perfect-freehand` (MIT).

**Umgesetzt (16.12.2026):**
- Bildblock mit Eigenschaft `annotations`: JSON mit `aspect` und `shapes`. Feste Palette, Zahlen zwischen −0,5 und 1,5, Text höchstens 120 Zeichen, höchstens 200 Formen. Der Server bereinigt die Eigenschaft in `validateDoc`; eine ungültige Form verwirft die ganze Eigenschaft, das Bild bleibt.
- SVG nur aus geprüften Daten, Text maskiert (`shared/annotations.ts`).
- Editor als Vollbilddialog. Ansicht, Großansicht und PDF zeichnen dieselbe Ebene. Markdown erhält einen Hinweis mit den Beschriftungen, die Suche indiziert die Beschriftungen.
- Ohne neue Abhängigkeit, auch Freihand ohne `perfect-freehand`.

### 9. Dokumentformat und Rückweg

**Befund (geprüft mit dem echten 0.3.1-Build):**
- 0.3.1 verwirft unbekannte Block-Eigenschaften (Markierungen, Wiedervorlage) beim nächsten Speichern, ohne Meldung.
- Tage mit unbekannten Blocktypen (Spalten) öffnet 0.3.1 nicht.
- Eine Datenbank mit Schema 2 öffnet 0.3.1 gar nicht.

**Entscheidung:**
- `DOC_FORMAT` in `shared/document.ts`, hochzuzählen, sobald ein Release Inhalte hinzufügt, die eine ältere App beim Speichern verlieren würde.
- `PUT /api/days/:date` nimmt nur dieses Format an, sonst 426 mit dem gespeicherten Tag.
- Entwürfe merken sich ihr Format. Ein Entwurf einer älteren App wird Konfliktkopie, nie der Tag.
- Konfliktkopien, Änderungen aus der Fragenliste und Wiederherstellungen bleiben erlaubt, weil sie nichts ersetzen.
- Rückweg: `npm run rueckweg-0.3` schreibt einen neuen Datenordner mit Schema 1. Was 0.3 verwerfen würde, wird vorher sichtbarer Text und wird gelistet. Der 0.4-Ordner wird nur gelesen.

**Verworfen:**
- eine 0.3.2 als Rückweg-Ziel: Sie müsste alle neuen Inhalte kennen.
- eine Umwandlung im bestehenden Ordner: Sie wäre nicht umkehrbar.

### 10. Bezug einer Frage über die Block-Kennung

Eine Frage aus „Frage dazu“ speichert die Kennung des Blocks (`about`, Teil von Format 2, da 0.4 noch nicht veröffentlicht ist). Die Position allein ginge beim Verschieben verloren; Text als Bezug veraltet beim Bearbeiten. BlockNote behält Kennungen beim Verschieben, also bleibt der Bezug erhalten.
- Steht die Frage direkt unter dem Block, wird nichts angezeigt; sonst ein leiser Verweis „zu: …“ mit Sprung zum Block.
- Ist der Block gelöscht, gilt die Frage als ohne Bezug, nichts bricht.
- Der Rückweg zu 0.3 schreibt den Bezug als Text in die Frage.
- Für die Wiedervorlage zählen außerdem Tage, die in LernPilot als Feiertag, Urlaub, krank oder frei markiert sind (`/api/days-off`). Ein Ferienkalender ist ausdrücklich nicht gewünscht.

**Verworfen:** Frage als Kind des Blocks (geht nur bei Listen und Text, nicht bei Bild und Code); Bezug über Textausschnitt.

### 11. Betrieb unabhängig von Entwicklungswerkzeugen

Am 15.12. lief der Server nach einem Neustart aus einem Entwicklungswerkzeug heraus, das als Windows-Paket (MSIX) installiert ist, und schrieb in eine umgeleitete Kopie des Datenordners. Deshalb prüft der Start in dieser Reihenfolge: umgeleiteter AppData-Ordner (Prüfdatei im App-Paket-Cache), Produktionsport, zweiter Server auf demselben Ordner (`server.lock` und Befehlszeile des Prozesses). Jeder Abbruch schreibt `start-fehler.txt`, der Autostart zeigt ihn an.

### 7. KI-Aufbereitung zurückgestellt

Keine KI-Dienste, keine erzeugten Notizen oder Textvorschläge.

### 8. Branding und Beta: erst trennen, dann weitergeben

Der sichtbare Name ist von stabilen technischen Kennungen getrennt (`product.json`, ADR 0007). Umbenannt wurde nichts.
