# Code-Richtlinien Tagstep

Kurz und verbindlich. Begründungen der größeren Entscheidungen stehen in `docs/adr/`.

## Vor jedem Commit

```
npm run check        # Typprüfung, Biome (Lint + Format), Vitest
npm run e2e          # bei Änderungen an Web-App oder API
npm run e2e:layout -- http://localhost:<port> <ordner> --assert   # bei Änderungen an Layout oder CSS
#   bei frischem Datenordner zusätzlich --code=<Einrichtungscode> (Ausgabe des Servers, einrichtungscode.txt)
```

`npm run format` korrigiert Formatierung und Importreihenfolge. Ein Commit mit roten Prüfungen ist nicht fertig.

## Sprache

- Bezeichner, Kommentare und Commit-Messages auf Englisch. Die Oberfläche bleibt Deutsch.
- Fachbegriffe, die als Daten gespeichert oder in Links stehen, bleiben deutsch (`frage`, `merksatz`, `geklaert`, `#/tag/…`). Sie umzubenennen würde bestehende Daten und Lesezeichen brechen.
- Kommentare erklären das *Warum* (Grund, Grenze, Sicherheitsfolge), nicht das *Was*.

## Aufbau

| Ort | Inhalt | Regel |
| --- | --- | --- |
| `shared/` | Kalender, Dokumentformat, Index, Markdown, Treffermarkierung | Reiner Code ohne Node- oder Browser-API. Server und Web importieren dieselbe Datei, nie eine Kopie. |
| `server/app.ts` | Prüfungen für jede Anfrage (Host, Herkunft, Sitzung), Fehlerbehandlung, statische Dateien | Keine Endpunkte hier. |
| `server/routes/` | Endpunkte nach Bereich (`session`, `days`, `files`, `views`, `operations`) | Eingaben über `validation.ts` prüfen, Fehler als `HttpError`. |
| `server/db.ts`, `queries.ts` | Schreiben bzw. Lesen der Datenbank | Jede Änderung an einem Tag läuft über `db.ts` (eine Transaktion, Revision, Index). |
| `web/src/lib/` | Datum, Routing, Hooks, Farbschema, Ereignisse, Beschriftungen | Eine Funktion hat genau einen Ort. Vor dem Schreiben suchen, ob es sie schon gibt. |
| `web/src/components/` | Teile, die mehrere Ansichten nutzen (Icon, Suchtreffer) | |
| `web/src/views/` | Seiten; `views/day/` die Tagesansicht mit ihren Hooks | Logik mit Zustand oder Effekten in Hooks (`useDaySync`, `useJumpToBlock`), nicht in großen Komponenten. |
| `web/src/sync.ts`, `local.ts` | Speichern, Offline-Entwürfe, Konflikte | Sicherheitskritisch für Lerninhalte, siehe unten. |

## Sicherheit und Datenintegrität

Diese Stellen werden nicht aus Stilgründen vereinfacht. Jede Änderung braucht einen Test, der das Verhalten belegt:

- Zugriffsschutz nach der *zugeordneten Route* (`req.routeOptions.url`) mit Positivliste `PUBLIC_ROUTES`, nicht nach der rohen URL.
- Hostname-Prüfung (421), Herkunftsprüfung für schreibende Anfragen (403), Passwort-Einrichtung nur mit dem Einrichtungscode.
- Vergessenes Passwort: Nur `scripts/passwort.ts` ersetzt es, nie eine Route. Das Passwort kommt nur über die Eingabe, nie über Argumente, Umgebungsvariablen oder das Protokoll.
- `saveDay`: Revisionsvergleich (409 statt Überschreiben), Sicherungsstand vor großem Textverlust.
- `DaySync`: lokaler Entwurf vor dem Senden, Konfliktkopie, Warnung vor dem Schließen bei ungesichertem Text.
- Hochgeladene Dateien: Prüfsumme, erlaubte Typen, `sandbox`-CSP.
- Wiederherstellung: Revisionen werden über die höchste Revision der ersetzten Datenbank und die Uhrzeit gehoben, damit offene Geräte eine Konfliktkopie erzeugen statt zu überschreiben.
- Trennung Entwicklung/Produktion: `defaultHome()` und `refuseProductionPort()` (`server/config.ts`) laufen, bevor eine Datenbank geöffnet wird.

Werte aus Anfragen sind nie vertrauenswürdig: Zahlen über `queryInt`, Datumswerte über `parseDate`, Dokumente über `validateDoc`.

## TypeScript

- Node führt den Server ohne Build aus (Type Stripping): keine `enum`, keine Parameter-Properties, Importe mit `.ts`-Endung.
- Keine `!`-Assertions im Anwendungscode; in Tests erlaubt.
- Typen für Routen über Fastify-Generics (`app.get<{ Params: … }>`), nicht über Casts.
- Benannte Konstanten für fachliche Zahlen (`POLL_MS`, `LOSS_RATIO`), mit Einheit im Namen, wenn es eine Zeit ist.

## CSS

- Stylesheets in `web/src/styles/`, nach Bereich getrennt; `index.css` legt die Reihenfolge fest. Keine statischen `style={…}` in JSX. Ausnahme: Werte, die erst zur Laufzeit feststehen (Position der Kopieren-Schaltfläche).
- Alle Farben, Größen, Abstände, Radien, Schatten und Höhen kommen aus `tokens.css` (Fokus- und Hervorhebungsringe über `box-shadow` ausgenommen). Neue Werte erst als Token anlegen, wenn sie mehrfach gebraucht werden.
- Schrift in `rem` (respektiert die Schriftgröße des Browsers), Rahmen und Schatten in `px`.
- Zustände, die auch Hilfstechnik kennen muss, stehen nur im ARIA-Attribut, und das CSS liest es (`[aria-current="page"]`, `[aria-pressed="true"]`, `[aria-selected="true"]`, `:has(:checked)`). So können Anzeige und Zugänglichkeit nicht auseinanderlaufen.
- Varianten als `data-`Attribut (`data-kind`, `data-status`, `data-tone`). Rein optische Zustände ohne Bedeutung für Hilfstechnik dürfen `is-*`-Klassen sein (`is-today`, `is-empty`, `is-focus`).
- Die Farben der Markierungsarten stehen genau einmal (`base.css`, `--kind-fg`/`--kind-bg`).
- Kein `!important`. Wenn eine Regel nicht greift, Spezifität verstehen (z. B. `:where()`), nicht übertrumpfen.
- Platzprobleme an der Ursache lösen: Container Queries auf den tatsächlich verfügbaren Platz (`container: day`, `editor`, `page`), Umbruch statt horizontalem Scrollen, kein `overflow: hidden` gegen Überlauf.
- BlockNote nur über seine Theme-Variablen (`--bn-…` auf `.bn-root`) anpassen. Bei einem BlockNote-Update die Namen in `react/src/editor/theme.css` prüfen.
- Bedienelemente mindestens `--control-h-sm` hoch (Maus 32 px); auf Touch-Geräten (`pointer: coarse`) sind beide Höhen 48 px.
- Eine Beschriftung darf nur ausgeblendet werden, wenn sie bei Hover *und* Tastaturfokus als Tooltip erscheint (ein natives `title` zeigt sich beim Fokus nicht). Auf Touch-Geräten wird nie ausgeblendet.

- Radien nur über die vier Tokens (`--radius-sm`, `--radius`, `--radius-lg`, `--radius-pill`), dazu `50 %` für Kreise. Hover und Fokus zeigen Zustand (Rahmen, Hintergrund), keine dekorativen Bewegungen, Verläufe, Blur oder Transparenz. Animation nur, wenn sie eine Folge der eigenen Aktion zeigt (Sprungziel aufblitzen), immer mit `prefers-reduced-motion`.
- Bibliotheks-CSS (BlockNote, Mantine) wird nicht kopiert oder überschrieben, um Messwerte eines Prüfwerkzeugs zu verbessern; ein Befund zählt erst, wenn er in `web/src/styles/` liegt.

## Browserkonsole

- Ziel ist eine leere Konsole bei normaler Nutzung: keine Fehler, keine Warnungen, keine Einträge im DevTools-Bereich „Issues“. `npm run e2e` prüft Seite *und* Service Worker (über das DevTools-Protokoll) und schlägt bei jedem neuen Eintrag fehl. Eine begründete Ausnahme wird im Test mit Grund benannt, nicht pauschal gefiltert.
- Jedes Formularfeld hat `name` (oder `id`), jedes verzögert geladene Bild `width` und `height`.
- Service Worker: eine Antwort wird kopiert (`clone()`), *bevor* sie an die Seite geht; Schreiben in den Cache läuft über `event.waitUntil`. Fehler werden nicht mit `catch` verschluckt. Bei jeder Änderung an `sw.js`: `tests/sw.test.ts` ergänzen, bei geändertem Inhalt des App-Caches den Cache-Namen erhöhen.

## Kommentare und Texte

- Kein Kommentar, der den Code nacherzählt („Initialize state“, „Handle click“). Ein Kommentar nennt Grund, Grenze, Sicherheitsfolge oder eine Eigenheit einer Bibliothek. Veraltete Kommentare werden mit dem Code geändert.
- Abkürzungen mit bekannter Grenze: `// shortcut: <Grenze>, <wann ausbauen>`.
- Oberflächentexte sind Arbeitsanweisungen: kurz, direkt, ohne Werbesprache und Ausrufezeichen. Fehlermeldungen sagen, was passiert ist und was jetzt zu tun ist; „nichts wurde geändert“, wenn das zutrifft.

## Barrierefreiheit (WCAG 2.2 AA)

- Jede Schaltfläche hat einen sichtbaren Text oder ein `aria-label`; Icons sind `aria-hidden`.
- Alles ist per Tastatur erreichbar; Fokus sichtbar (`:focus-visible`).
- Ausnahmen von Lint-Regeln nur mit Begründung im Code (`biome-ignore … : Grund`) bzw. in `biome.json` für die Befehlspalette (ARIA-Combobox mit `aria-activedescendant`: die Optionen sind bewusst nicht fokussierbar).

## Tests

- Fehler zuerst mit einem fehlschlagenden Test oder einer nachvollziehbaren Reproduktion belegen.
- Server und `shared/`: Vitest (`tests/`). Bedienabläufe: `e2e/run.mjs`. Layout: `e2e/layout.mjs`.
- Testdaten nur in Temp-Ordnern oder `data-dev/`, nie in `%LOCALAPPDATA%\LernPilot`.
- Ergebnisse nur so berichten, wie sie gelaufen sind.
