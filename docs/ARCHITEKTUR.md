# Architektur

Überblick für alle, die den Code lesen, prüfen oder ändern möchten. Die Gründe für die einzelnen Entscheidungen stehen in
den [Entscheidungsprotokollen](#entscheidungen), die Regeln für neuen Code in
[CODE_GUIDELINES.md](../CODE_GUIDELINES.md).

## Auf einen Blick

Tagstep ist ein lokaler Server mit einer Web-Oberfläche. Der Server speichert alles in einem Datenordner: eine
SQLite-Datenbank und die Bilder als einzelne Dateien. Es gibt keine Cloud, kein Benutzerkonto bei einem Anbieter und keine
Nutzungsstatistik. Technische Namen mit `lernpilot` stammen aus der Zeit vor der Umbenennung und bleiben, damit vorhandene
Installationen ihre Daten behalten ([ADR 0013](adr/0013-umbenennung-tagstep.md)).

```mermaid
flowchart LR
  subgraph Browser["Browser (PC, Laptop, Handy)"]
    UI["Oberfläche<br/>React, BlockNote"]
    IDB[("Entwürfe<br/>IndexedDB")]
    SW["Service Worker<br/>Offline-Kopie der App"]
    SB["Spielwiese<br/>abgeschotteter Rahmen"]
  end
  subgraph Server["Server (Node.js, Fastify)"]
    APP["Prüfungen je Anfrage<br/>server/app.ts"]
    R["Endpunkte<br/>server/routes/"]
  end
  subgraph Daten["Datenordner"]
    DB[("lernpilot.db<br/>SQLite")]
    F["files/<br/>Bilder"]
    B["backups/"]
  end
  Z["weiteres Sicherungsziel<br/>USB, NAS"]
  UI --> IDB
  UI -- "/api, /files" --> APP --> R
  SW -.- UI
  UI -. "nur Nachrichten" .- SB
  R --> DB
  R --> F
  DB --> B
  F --> B
  B -. "auf Wunsch" .-> Z
```

Derselbe Code läuft in drei Formen:

| Form | Was dazukommt | Anleitung |
| --- | --- | --- |
| Windows-App | Setup, eigene Node-Laufzeit, Starter mit Symbol im Infobereich (`tools/package/`) | [INSTALLATION-WINDOWS.md](../INSTALLATION-WINDOWS.md) |
| Docker | Image für AMD64 und ARM64 (`Dockerfile`, `docker/`) | [INSTALLATION-DOCKER.md](../INSTALLATION-DOCKER.md) |
| aus dem Quellcode | Installationsskript für Windows (`tools/windows/`) | [INSTALLATION.md](../INSTALLATION.md) |

## Aufbau des Quellcodes

| Ordner | Aufgabe |
| --- | --- |
| `shared/` | Fachlogik ohne Node- oder Browser-Schnittstellen: Kalender, Dokumentformat, Index, Markdown, Richtlinie der Spielwiese. Server und Oberfläche nutzen dieselben Dateien. |
| `server/` | Fastify-Server in TypeScript, von Node.js ohne Build ausgeführt. `app.ts` prüft jede Anfrage, `routes/` enthält die Endpunkte nach Bereich, `db.ts` schreibt, `queries.ts` liest. |
| `web/` | Oberfläche mit React und dem Editor BlockNote, von Vite gebaut. `sync.ts` und `local.ts` speichern, `editor/` erweitert BlockNote, `playground/` enthält die Spielwiese, `views/` die Seiten. |
| `scripts/` | Wiederherstellung und Rückwege auf ältere Versionen |
| `tools/` | Pakete bauen, Releases prüfen und freigeben, Lizenzhinweise erzeugen |
| `tests/`, `e2e/` | Tests ohne Browser (Vitest) und mit Browser (Playwright in Microsoft Edge) |

Zur Laufzeit braucht der Server vier Pakete: `fastify`, `@fastify/static`, `@fastify/cookie` und `fflate`. Datenbank und
Verschlüsselungsfunktionen bringt Node.js mit. Alles andere wird nur zum Bauen und Testen gebraucht.

## Daten

**Ein Tag ist ein Dokument.** Die Tabelle `days` enthält je Datum den Inhalt als JSON des Editors und eine Revisionsnummer.
Themen, Fragen, Merksätze, Suche und Wochenübersicht werden beim Speichern daraus abgeleitet (`blocks`, `tag_sections`,
`day_summary`, Volltextindex `blocks_fts`) und lassen sich jederzeit neu berechnen. Frühere Fassungen liegen in
`revisions`.

**Bilder** heißen nach der Prüfsumme ihres Inhalts (`files/<sha256>.<Endung>`). Dasselbe Bild liegt deshalb nur einmal auf
der Platte, und ein beschädigtes fällt auf. Erlaubt sind PNG, JPEG, GIF, WebP und PDF. SVG nicht, denn es kann Skripte
enthalten.

**Migrationen** laufen beim Start in einer Transaktion. Vorher schreibt der Server eine Sicherung des alten Stands. Eine
Datenbank mit neuerem Schema öffnet er nicht.

## Speichern und Konflikte

```mermaid
sequenceDiagram
  participant E as Editor
  participant L as IndexedDB
  participant S as Server
  E->>L: Entwurf nach 0,25 s
  E->>S: Tag mit Revision 7, etwa 1 s nach der letzten Eingabe
  alt Server steht bei Revision 7
    S-->>E: gespeichert, Revision 8
  else ein anderes Gerät war schneller
    S-->>E: 409, neuerer Stand
    E->>S: eigene Fassung als Kopie unter „Versionen“
  end
```

Der Server nimmt eine Änderung nur auf Basis der Revision an, die er selbst hat. So überschreibt kein Gerät das andere. Es
wird nicht automatisch zusammengeführt: Der neuere Stand bleibt sichtbar, die andere Fassung liegt als Kopie bereit. Ohne
Verbindung sammeln sich Entwürfe und Bilder im Browser und werden später gesendet.

Im Browser sendet immer nur einer. Die offene Seite sendet ihren Tag selbst, liegengebliebene Entwürfe anderer Tage gehen im
Hintergrund hinaus. Innerhalb eines Fensters kommen Sendungen desselben Tages nacheinander dran. Zwischen Fenstern hält die
offene Seite eine Sperre des Browsers (Web Locks), die das Hintergrundsenden beachtet. Diese Sperre verhindert nur doppelte
Kopien. Vor dem Überschreiben schützt allein die Revision. Web Locks gibt es nur über `localhost` und HTTPS, ohne sie bleibt
es bei der Reihenfolge im Fenster und der Prüfung auf dem Server.

## Sicherung und Wiederherstellung

- Stündlich, wenn sich etwas geändert hat, beim Beenden, vor jedem Versionswechsel und auf Knopfdruck: eine vollständige
  Kopie der Datenbank (`VACUUM INTO`) mit Integritätsprüfung, dazu neue Bilder.
- Weitere Ziele wie USB-Laufwerk oder NAS bekommen Kopien. Jede neu kopierte Datei wird gelesen und per Prüfsumme
  verglichen.
- Eine Wiederherstellung prüft zuerst die Sicherung und bewahrt den bisherigen Stand auf. Die letzte lässt sich
  zurücknehmen.
- Eine Sicherungsdatei (ZIP) bringt alle Einträge und Bilder auf ein anderes Gerät, auch zwischen Windows und Docker. Sie
  enthält weder Passwort noch Anmeldungen.

## Sicherheit

Tagstep ist für eine Person gebaut. Der Server ist standardmäßig nur auf demselben PC erreichbar (`127.0.0.1`). Für
andere Geräte sind ein eigenes VPN wie Tailscale oder ein Reverse Proxy mit HTTPS vorgesehen.

Jede Anfrage durchläuft in `server/app.ts` dieselben Prüfungen:

```mermaid
flowchart TD
  A[Anfrage] --> H{"Hostname erlaubt?"}
  H -- nein --> X1["421"]
  H -- ja --> O{"schreibend von<br/>fremder Seite?"}
  O -- ja --> X2["403"]
  O -- nein --> P{"Route öffentlich?"}
  P -- ja --> E[Endpunkt]
  P -- nein --> S{"Sitzung gültig?"}
  S -- nein --> X3["401"]
  S -- ja --> E
```

- **Hostname:** Nur bekannte Namen werden bedient. Das verhindert, dass eine fremde Webseite den Server über einen eigenen
  Namen erreicht (DNS-Rebinding).
- **Anmeldung:** Ein Endpunkt braucht eine Sitzung, wenn er nicht ausdrücklich ausgenommen ist. Entschieden wird nach der
  zugeordneten Route, nicht nach der Adresse, wie sie gesendet wurde. Das Passwort liegt nur als scrypt-Hash vor,
  Sitzungen nur als Hash ihres Schlüssels.
- **Raten des Passworts:** Nach zehn falschen Versuchen gilt eine Wartezeit von 15 Minuten, für alle unbekannten Geräte zusammen und
  unabhängig von ihrer Adresse. Ein Gerät, das schon angemeldet war, zählt für sich und wird deshalb nicht mit ausgesperrt
  ([ADR 0022](adr/0022-passwort-raten.md)).
- **Ersteinrichtung:** Das erste Passwort lässt sich nur mit dem Einrichtungscode festlegen. Er steht im Datenordner und
  in der Ausgabe des Servers. Die Windows-App bringt ihn selbst mit ([ADR 0017](adr/0017-ersteinrichtung-nur-mit-code.md)).
- **Vergessenes Passwort:** Kein Endpunkt ersetzt es. Das macht `scripts/passwort.ts` auf dem Rechner selbst, neben dem laufenden
  Server oder ohne ihn. Nachweis ist der Schreibzugriff auf die Datenbank, nicht die Adresse einer Anfrage. Unter Windows nimmt ein
  Fenster des Starters das neue Passwort entgegen, die Anmeldeseite kann es nur öffnen ([ADR 0018](adr/0018-passwort-zuruecksetzen.md)).
- **Inhalte:** Eine Content Security Policy lässt nur eigene Skripte zu. Hochgeladene Dateien werden mit eigener,
  abgeschotteter Richtlinie ausgeliefert.
- **Spielwiese:** JavaScript aus den Notizen startet nie von selbst. Es läuft in einem Rahmen mit fremdem Ursprung, ohne
  Netz und ohne Zugriff auf Notizen oder Sitzung. Fehlt im Browser eine der nötigen Schutzfunktionen, bleibt JavaScript aus.
  Geprüft ist das in Microsoft Edge.

Was nicht zum Schutzumfang gehört, steht in der [Sicherheitsrichtlinie](../SECURITY.md#bekannte-grenzen). Die Funde der
automatischen Codeprüfung sind in [CODEQL.md](CODEQL.md) einzeln eingeordnet.

## Verbindungen nach außen

Tagstep sendet keine Einträge, Bilder oder Nutzungsdaten. Nach außen geht es nur in diesen Fällen:

| Verbindung | Wann | Gegenseite | Was sie erfährt |
| --- | --- | --- | --- |
| Suche nach Updates | nach *Jetzt suchen*, oder höchstens einmal am Tag, wenn das erlaubt wurde | `api.github.com`, für die Dateien `github.com`, `objects.githubusercontent.com` und `release-assets.githubusercontent.com` | übliche Verbindungsdaten wie die IP-Adresse |
| Update laden (nur Windows) | nach *Update laden* | dieselben Adressen | dasselbe |
| Bild einer fremden Webseite | beim Öffnen eines Tages, in den Text mit solchen Bildern kopiert wurde | die Webseite, von der das Bild stammt | übliche Verbindungsdaten, aber nicht die Adresse von Tagstep (`Referrer-Policy: no-referrer`) |
| Weiteres Sicherungsziel | bei jeder Sicherung, wenn eines eingetragen ist | der eingetragene Ordner, zum Beispiel auf einem NAS | die Sicherung selbst, unverschlüsselt |

Die ersten beiden und die Sicherung gehen vom Server aus, die Bilder lädt der Browser. Mit Tastatur, Zwischenablage oder
Datei eingefügte Screenshots liegen dagegen immer im Datenordner. Alles andere sperrt die Content Security Policy: Der Browser holt weder
Skripte, Schriften oder Videos von fremden Adressen, noch lädt die Live-Vorschau oder die Spielwiese etwas nach.

Eine Suche fragt die Liste der Versionen und die signierte Beschreibung der neuesten Version ab, ohne Anmeldung und ohne
Kennung der Installation. Wo sie nachfragt, steht in `product.json` (`release.releaseRepository`).

## Updates und Releases

Ein Release besteht aus dem Windows-Setup, den Docker-Images, `SHA256SUMS` und einer Beschreibung je Kanal
(`manifest-<Kanal>.json`). Beschreibung und Prüfsummen sind mit Ed25519 signiert. Der private Release-Schlüssel liegt nie im
Repository. Die öffentlichen Schlüssel stehen in `product.json`.

Übernahme, Bau, Signatur und Veröffentlichung laufen nach Freigabe des Herausgebers in einem privaten Freigabe-Repository
([ADR 0024](adr/0024-freigabe-und-release-automatisch.md)). Dort liegt der Release-Schlüssel als Secret, das kein Job mit Code
des Kandidaten erhält. Der Notfallschlüssel bleibt offline.

Die App prüft Signatur, Kanal, Version, Reihenfolge, Ablaufdatum, Größe und Prüfsumme, bevor sie ein Update anbietet.
Installiert wird nur unter Windows, erst nach Bestätigung und nach einer geprüften Sicherung. In Docker zeigt sie nur die
Befehle. Gesucht wird in den Releases dieses Repositorys ([ADR 0016](adr/0016-updates-ohne-anmeldung.md)). Steht in
`product.json` stattdessen `OFFEN`, fragt die App nirgends nach.

## Entscheidungen

| ADR | Thema |
| --- | --- |
| [0001](adr/0001-architektur.md) | Grundarchitektur: ein Server, ein Dokument je Tag, SQLite |
| [0002](adr/0002-codestruktur-und-styling.md) | Codestruktur und Styling |
| [0003](adr/0003-alltag-0.3.md) | Druck, Export, Sicherungsziele, Wiederholen |
| [0004](adr/0004-unterricht-0.4.md) | Wiedervorlage, Fragen mit Bezug, Editor-Funktionen |
| [0005](adr/0005-spalten-0.5.md) | Spalten im Editor |
| [0006](adr/0006-spielwiese-0.6.md) | Code-Spielwiese und ihre Abschottung |
| [0007](adr/0007-windows-beta.md) | Windows-App |
| [0008](adr/0008-docker-server.md) | Docker-Server |
| [0009](adr/0009-release-und-updates.md) | Signierte Releases |
| [0010](adr/0010-vollstaendige-sicherung.md) | Vollständige Sicherung |
| [0011](adr/0011-updates-in-der-app.md) | Updates in der App |
| [0013](adr/0013-umbenennung-tagstep.md) | Aus LernPilot wird Tagstep: was umbenannt ist und was bleibt |
| [0014](adr/0014-haengende-skripte.md) | Hängende Skripte in Vorschau und Spielwiese |
| [0015](adr/0015-fehlerseite-und-fehlerbericht.md) | Fehlerseite, Fehlerbericht und Sicherungshinweis |
| [0016](adr/0016-updates-ohne-anmeldung.md) | Updates aus dem öffentlichen Repository, ohne Anmeldung |
| [0017](adr/0017-ersteinrichtung-nur-mit-code.md) | Schutz vor anderen Konten auf demselben PC: Einrichtungscode, beide Adressen von `localhost` |
| [0018](adr/0018-passwort-zuruecksetzen.md) | Vergessenes Passwort am Rechner ersetzen |
| [0019](adr/0019-autostart-einstellung.md) | Autostart der Windows-App in den Einstellungen |
| [0020](adr/0020-links-im-standardbrowser.md) | Links aus der Windows-App im Standardbrowser |
| [0021](adr/0021-umwandeln.md) | Text und Blöcke umwandeln, Rückfrage vor Verlusten |
| [0022](adr/0022-passwort-raten.md) | Raten des Passworts bremsen, ohne den Besitzer auszusperren |
| [0023](adr/0023-pakete-auf-github.md) | Pakete auf GitHub bauen und prüfen (nie in Kraft, ersetzt durch 0024) |
| [0024](adr/0024-freigabe-und-release-automatisch.md) | Freigaben und Release automatisch, Bau privat |

Nummer 0012 betrifft nur die Vorbereitung dieses Repositorys und ist nicht enthalten.
