# ADR 0002: Codestruktur und Styling nach dem Refactoring

Status: angenommen, 15.12.2026 (umgesetzt in 0.2.0)

## Kontext

Version 0.1.0 ist seit dem 14.12.2026 in Benutzung. Der Code entstand in kurzer Zeit. Er funktioniert, war aber schwer zu ändern:

- `server/app.ts` enthielt alle 26 Endpunkte, die Prüfungen und die Validierung.
- Mehrere Hilfsfunktionen gab es zweimal: Werktag-Schritt, Treffermarkierung, Beschriftung der Arten, Wochenladen.
- `DayView.tsx` hatte rund 560 Zeilen mit sieben Komponenten.
- `styles.css` hatte 1635 Zeilen, 17 `!important` und dieselbe Farbzuordnung der Markierungsarten sechsmal.
- Die BlockNote-Anpassung lief über Variablennamen, die es in BlockNote 0.58 nicht mehr gibt. Deshalb zeigte der Editor sein eigenes Grau.

Sichtbare Folgen: Die Werkzeugleiste schnitt bei jeder Fenstergröße Werkzeuge ab (191 bis 363 px). Der Kopf der Tagesansicht nahm 280 px Höhe ein. Bei 1280 × 720 (Full HD mit 150 % Skalierung) scrollte die Seitenleiste.

Vorgabe: kein Redesign, keine Neuentwicklung; sicherheitskritischer Code wird nicht aus Stilgründen vereinfacht.

## Entscheidungen

1. **`shared/` für reine Fachlogik** (Kalender, Dokumentformat und Index, Markdown, Treffermarkierung). Server und Web-App importieren dieselben Dateien. Verworfen: ein npm-Workspace-Paket, weil es für ein Projekt dieser Größe Build- und Werkzeugaufwand ohne Nutzen bringt.
2. **Endpunkte nach Bereichen in `server/routes/`**, registriert mit `registerXRoutes(app, db, …)` direkt auf der App. `app.ts` behält nur, was für jede Anfrage gilt: Host, Herkunft, Sitzung nach zugeordneter Route, Header, Fehler. Bewusst *keine* Fastify-Plugins mit `app.register`, weil deren Kapselung die globalen Hooks auf Unterbäume verteilen würde und das Sicherheitsmodell schwerer prüfbar wäre.
3. **Ein Fehlertyp `HttpError`** und eine Validierungsschicht (`validation.ts`). Ungültige Zahlen in Abfragen ergeben Standardwerte statt HTTP 500 (Befund beim Refactoring, mit Test belegt).
4. **Web-App:** Hilfsfunktionen nach Zuständigkeit in `web/src/lib/` statt einer Sammeldatei `util.ts`. Die Tagesansicht ist ein Ordner mit Hooks für Zustand und Effekte (`useDaySync`, `useJumpToBlock`). `sync.ts` (Speichern, Offline, Konflikte) bleibt unverändert, weil es im unabhängigen Review geprüft wurde.
5. **Styling:**
   - Stylesheets nach Bereich, Design-Tokens mit englischen Namen, Typografie in `rem`.
   - Zustände als `data-`/ARIA-Attribute; die Farben der Markierungsarten stehen genau einmal über `--kind-fg`/`--kind-bg`.
   - BlockNote wird ausschließlich über seine Theme-Variablen auf `.bn-root` angepasst. Die Spezifität reicht ohne `!important`, weil der Selektor `html` vorangestellt hat.
   - Platz wird über Container Queries auf die tatsächlich verfügbare Breite verteilt: Tagesspalte, Editor-Karte, Seite. Verworfen: weitere Media-Query-Stufen, weil Seitenleiste und Randspalte die Breite unabhängig vom Fenster verändern.
6. **Werkzeugleiste in der Editor-Karte, ohne horizontales Scrollen.** Mit Maus und einer Editorbreite zwischen 28 und 60rem verlieren die Strukturwerkzeuge ihre Beschriftung; der Name erscheint dann als Tooltip bei Maus und Tastaturfokus. Die Markierungsarten behalten ihre Namen immer, weil ihre Symbole allein am wenigsten verständlich sind. Auf Touch-Geräten bleiben alle Namen sichtbar und die Leiste bricht um. Unter 28rem (Handy) stehen zwei Reihen à fünf mit kurzen Namen unter dem Symbol.
7. **Schreibspalte und Randspalte werden gemeinsam zentriert**, damit freier Platz bei großen Bildschirmen oder kleinem Zoom an den Rändern liegt und nicht zwischen Text und Gliederung.
8. **Werkzeuge:**
   - Biome für Lint, Format und Importe: ein Werkzeug statt ESLint und Prettier, schnell, ohne Plugins.
   - `e2e/layout.mjs` prüft 8 Fenstergrößen inklusive 150 % Skalierung, abgeschnittene Werkzeuge und axe in hell und dunkel.

## Folgen

- Gleiches Verhalten, gleiche Daten, keine Schemaänderung. Ein Update ist ein Austausch des Codes plus `npm ci` und `npm run build`.
- Bei einem BlockNote-Update müssen die Theme-Variablen geprüft werden (Hinweis in `CODE_GUIDELINES.md`).
- `field-sizing: content` (Modulfeld) und Container Queries setzen einen aktuellen Chromium, Safari oder Firefox voraus. Ältere Browser zeigen ein festes Modulfeld bzw. die schmale Anordnung.
