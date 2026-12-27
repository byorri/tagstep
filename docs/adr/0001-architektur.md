# ADR 0001: Architektur von LernPilot v1

Status: angenommen, 14.12.2026

## Kontext

Ein Lernender, ein eigener Server (PC mit Windows 11), Zugriff vom selben PC, einem Laptop und einem iPhone. Unterwegs reißt die Verbindung ab. Hunderte Lerntage mit vielen Screenshots. Laufende Kosten 0 €. Nicht ungeschützt im Internet. Andere Dienste auf demselben PC dürfen nicht gestört werden (eigener Port 8430).

## Entscheidungen

1. **Node 24 + Fastify 5 + `node:sqlite`, TypeScript ohne Build.** Keine nativen Module, kein Compiler im Betrieb. Nur Type-Stripping-fähige Syntax (`erasableSyntaxOnly`).
2. **Ein Tag = ein Dokument** (BlockNote-JSON) mit Revision. Themen, Fragen, Merksätze, Suche und Wochenübersicht werden beim Speichern aus dem Dokument abgeleitet (Tabellen `blocks`, `tag_sections`, `day_summary`, FTS5). Keine zweite Datenhaltung, keine Doppelerfassung.
3. **Volltextsuche mit FTS5-Trigramm** (`remove_diacritics 1`): Wortteile und Code-Fragmente ab drei Zeichen, Groß/Klein und Umlaut-Akzente egal; kürzere Begriffe über LIKE.
4. **Speichern ohne komplexes Offline-Sync.** Der Browser hält einen Entwurf je Tag in IndexedDB (nach 0,25 s) und sendet ihn nach ~1 s. Der Server nimmt nur Änderungen auf Basis seiner aktuellen Revision an (optimistische Sperre, sonst 409). Bei Konflikt gewinnt der Serverstand, die abgewiesene Fassung wird als Version „Konflikt“ gespeichert. Damit geht nichts verloren, ohne CRDT/Merge-Logik. Bewusst verworfen: Yjs/CRDT (zu komplex für einen Nutzer), reines Server-Speichern (Verlust bei Verbindungsabbruch). *Ergänzung 25.12.2026 (0.7.0-beta.5):* Pro Tag sendet im Browser nur einer, siehe „Speichern und Konflikte“ in `docs/ARCHITEKTUR.md`. Vorher sendeten die verlassene Seite und das Hintergrundsenden denselben Entwurf, der zweite wurde zur überflüssigen Kopie. Die Prüfung der Revision ist unverändert.
5. **Bilder inhaltsadressiert** (`/files/<sha256>.<ext>`). Der Browser berechnet den Hash, legt das Bild sofort in den Cache (sichtbar auch offline) und in eine Upload-Warteschlange; der Server prüft den Hash. Doppelte Bilder belegen keinen Platz, Sicherungen kopieren jedes Bild nur einmal. Erlaubt: PNG, JPEG, GIF, WebP, PDF; kein SVG.
6. **Versionen:** höchstens alle 10 Minuten ein Zwischenstand, zusätzlich vor großen Löschungen, bei Konflikten und vor Wiederherstellungen; nach 7 Tagen ausgedünnt auf einen pro Tag.
7. **Sicherung:** stündlich bei Änderung, `VACUUM INTO` + `integrity_check`, Bilder inkrementell, auf beliebig viele Ziele (lokal plus NAS/USB). Aufbewahrung 48 h / 30 Tage / 26 Wochen / Monate. Wiederherstellung als Skript mit Sicherheitskopie, getestet auch für den Totalverlust.
8. **Zugriff:** Server bindet nur an 127.0.0.1. Fernzugriff ausschließlich über Tailscale Serve auf eigenem HTTPS-Port 8443 (Tailnet, kein Funnel). Ein Passwort (scrypt), Ersteinrichtung nur direkt am PC (seit ADR 0017 nur mit Einrichtungscode), Sitzungs-Cookie HttpOnly/SameSite=Lax/Secure unter HTTPS, 180 Tage. Host-Allowlist, Herkunftsprüfung für schreibende Anfragen (Hostname, damit der Proxy-Port keine Rolle spielt), CSP, Bremse gegen Passwortraten.
9. **Editor BlockNote 0.58** (MPL-2.0, unverändert genutzt) mit eigenem Block „callout“ für Merksatz, Tipp, Fehler, Frage (offen/geklärt), Erklärung (mit Quelle) und Korrekturhinweis. Einfügen aus VS Code mit Sprache und Shiki-Hervorhebung, Bilder per Strg+V, Drag-and-drop und Dateiauswahl.
10. **Kalender:** ISO-Kalenderwochen, NRW-Feiertage per Osterformel, keine Online-Quelle.

## Folgen

- Gleichzeitiges Schreiben am selben Tag auf zwei Geräten führt zu einer Konfliktkopie statt einer Zusammenführung. Für einen Nutzer akzeptiert.
- Ohne HTTPS (z. B. http://<ip>:8430 im Heimnetz) fehlen Service Worker und Hash-Funktion; deshalb ist der Server gar nicht im LAN erreichbar, nur lokal und über Tailscale-HTTPS.
- Die Suche ist auf einige tausend Tage ausgelegt; das Archiv lädt alle Tage in einer Antwort (im Code als `shortcut` markiert, ab ~2000 Tagen seitenweise laden).
