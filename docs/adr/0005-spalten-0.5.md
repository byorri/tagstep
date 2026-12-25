# ADR 0005: Spalten in 0.5.0

Status: angenommen, 16.12.2026 (umgesetzt in 0.5.0)

## Kontext

Inhalte sollen sich nebeneinander anordnen lassen, ohne den Schreibfluss zu stören. Das XL-Paket von BlockNote fällt aus (GPL-3.0 oder kostenpflichtig, ADR 0004 §5). Ein Prototyp hat gezeigt, dass BlockNotes Kern-Layout-API (MPL-2.0) Spalten trägt.

## Entscheidungen

1. **Spalten sind Blöcke im Dokument:** `columnList` mit 2 bis 4 Spalten, darin `column` mit `width` als Anteil. Es gibt keine freie Positionierung und kein Raster. Reihenfolge der Blöcke beim Lesen, Suchen, Vorlesen und Export: links vor rechts.
2. **Umbauten am Dokument sind reine Funktionen auf dem Block-JSON** (`web/src/editor/columnOps.ts`), ausgeführt mit einem einzigen `replaceBlocks` in einer Transaktion. Damit bleiben die Blockkennungen erhalten, und Strg+Z nimmt den Umbau in einem Schritt zurück. Die Funktionen sind ohne Browser getestet.
3. **Neben einen Block ziehen:** Ein Ablegen am linken oder rechten Rand eines Blocks fängt LernPilot selbst ab, vor ProseMirror, und baut die Spalten mit denselben Funktionen. Jedes andere Ablegen bleibt bei BlockNote.
4. **Gestapelt per Container Query** auf die Breite der Schreibspalte (unter 36rem), nicht per Media Query, wie ADR 0002 §6.
5. **Dokumentformat 3.** Das Datenbankschema bleibt bei 2. Der Server prüft die Spaltenstruktur. Der Service-Worker-Cache steigt auf v5.
6. **Rückweg zu 0.4:** `npm run rueckweg-0.4` löst Spalten in Tagen und Versionen auf und hebt die Revisionen an. Der Quellordner wird nur gelesen.

## Folgen

- Alte Apps (0.4 und älter) speichern keinen Tag mehr (426). Einen Tag mit Spalten zeigen sie nicht an.
- Ein BlockNote-Update muss die Spalten-Schritte im E2E bestehen, denn die Layout-API ist jung.
