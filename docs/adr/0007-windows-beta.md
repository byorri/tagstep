# ADR 0007: Eigenständig installierbare Windows-Anwendung

Status: angenommen, 17.12.2026 (umgesetzt in 0.7.0-beta.1). Auftrag nach 0.6.0: LernPilot als normale Windows-Software bereitstellen, zuerst für eine kleine geschlossene Beta. Bestehende Installationen aus dem Quellcode bleiben unverändert.

## Kontext

- LernPilot ist ein Node-24-Server (Fastify, `node:sqlite`, TypeScript direkt ausgeführt) plus eine im Browser laufende React-App (PWA, Service Worker, IndexedDB für Offline-Entwürfe).
- Zur Laufzeit braucht der Server nur vier Pakete: `fastify`, `@fastify/static`, `@fastify/cookie`, `fflate`. Alles andere ist nur für den Build da.
- Die Sicherheit der Code-Spielwiese (ADR 0006) beruht auf der CSP, Trusted Types und einem eigenen Prozess für den Sandbox-Rahmen. Geprüft ist das nur in Edge. Fehlt etwas davon, bleibt JavaScript aus.
- Bisher: Git, Node und `install-lernpilot.cmd`, ein festes Konsolenfenster, Port 8430, Daten in `%LOCALAPPDATA%\LernPilot`.
- Auf dem Build-PC vorhanden: Node 24.22.3 (von der OpenJS Foundation signiert), der C#-Compiler von .NET Framework 4 (`csc.exe`, Teil von Windows) und Windows Sandbox. Dazu kommt Inno Setup 6.7.4, installiert nur für den Benutzer.

## Vergleich

| | Eigene Laufzeit + Installer + Starter (gewählt) | Electron | Tauri | Node SEA (eine EXE) | PWA nur im Browser |
|---|---|---|---|---|---|
| Aufwand | klein: Starter (~300 Zeilen C#), Setup-Skript, Build-Skript; App unverändert | groß: Hauptprozess, Fenster, Server als Kindprozess oder Umbau auf IPC, `node:sqlite` in Electrons Node erst prüfen | groß: Rust-Werkzeugkette, Node-Server als Sidecar trotzdem nötig | mittel: Server bündeln, `node:sqlite` und statische Dateien in SEA-Assets, wenig erprobt | gering, löst aber nichts: Server und Installation fehlen weiter |
| Größe/Speicher | Setup ~35 MB, Laufzeit Node ~60 MB + ein Edge-Fenster | +150 MB Chromium pro App, eigener Renderer | klein (WebView2) + Node-Sidecar | wie gewählt | – |
| Sicherheit Spielwiese | Edge, also genau der geprüfte Browser | eigener Chromium; Prozess-Isolierung und Trusted Types neu zu prüfen; Node-Integration ist eine zusätzliche Angriffsfläche | WebView2 = Edge-Engine, Isolierung von Sandbox-Rahmen nicht geprüft | wie gewählt | wie heute |
| Wartung | Node-Updates = `node.exe` tauschen; App-Code bleibt gleich wie in der Produktion | Electron-Updates alle 8 Wochen, Sicherheitsupdates Pflicht | zwei Sprachen, zwei Builds | SEA ändert sich noch zwischen Node-Versionen | – |
| Lizenzen | Node MIT; Inno Setup frei (für kommerzielle Nutzung bittet der Autor um eine Lizenz); Starter eigener Code | MIT | MIT/Apache | MIT | – |
| Erweiterbarkeit | Auto-Update später im Starter (Versionsdatei prüfen, Setup laden, signiert); Mac/Linux wären eigene Pakete | eingebauter Updater | eingebauter Updater | wie gewählt | – |

Electron und Tauri wären eine teilweise Neuentwicklung ohne Gewinn für die Nutzer: Die App ist schon eine Web-App, und Edge ist auf jedem Windows 10/11 vorhanden. Node SEA spart eine Ordnerebene, ist aber für ESM, TypeScript und `node:sqlite` noch nicht ausgereift.

## Entscheidung

**Eigene Node-Laufzeit, Starter-Programm, Inno-Setup-Installer. App-Code und Architektur bleiben.**

### Aufbau einer Installation (pro Benutzer, keine Adminrechte)

```
%LOCALAPPDATA%\Programs\LernPilot\     Programm, wird bei Updates ersetzt
  LernPilot.exe                        Starter (C#, WinForms, Fenster-Subsystem: keine Konsole)
  runtime\node.exe                     Node 24, unverändert und signiert
  app\server, app\shared, app\dist     Code wie in der Produktion
  app\node_modules                     nur die 4 Laufzeitpakete
  app\scripts\restore.ts               Wiederherstellung
  product.json, LIZENZEN\              Produktangaben, Lizenzhinweise
%LOCALAPPDATA%\LernPilotApp\           persönliche Daten, bleiben bei Update und Deinstallation
  lernpilot.db, files\, backups\, config.json
  browser\                             eigenes Edge-Profil des App-Fensters (Offline-Entwürfe, Service Worker)
  logs\server.log
```

- Der Datenordner heißt bewusst nicht `LernPilot`: Dort liegen die Daten einer Installation aus dem Quellcode. Der Name ist eine feste technische Kennung (`dataFolder` in `product.json`) und bleibt bei einer Umbenennung gleich.
- Die Datenbank liegt immer lokal. SQLite im WAL-Modus braucht gemeinsamen Speicher und zuverlässige Sperren; über SMB ist beides nicht gegeben. Netzlaufwerke (NAS) sind nur Sicherungsziel. Das konnte die App schon: Momentaufnahmen per `VACUUM INTO` und Bilder werden kopiert.

### Starter `LernPilot.exe`

- Nur eine Instanz pro Benutzer (benannter Mutex). Ein zweiter Start öffnet nur das Fenster.
- Startet `node.exe` ohne Fenster. Übergeben werden der Datenordner, `LERNPILOT_PORT=auto` und ein Zufallstoken für das Beenden. Der Starter hängt den Server an ein Job-Objekt mit „kill on close“, damit beim Absturz des Starters kein verwaister Server bleibt.
- Wartet auf `/api/health` und öffnet dann ein Edge-App-Fenster: `--app=http://localhost:<port>`, eigenes Profil unter `browser\`, `--no-first-run`. Fehlt Edge, kommt der Standardbrowser. Solange kein Passwort festgelegt ist, öffnet er die Seite mit dem Einrichtungscode (ADR 0017). Links zu anderen Seiten gehen seit 0.7.0-beta.9 an den Standardbrowser (ADR 0020).
- Symbol im Infobereich: Öffnen, Sicherung wiederherstellen …, Datenordner öffnen, Beenden. Beenden heißt sauber: Server per Token beenden (Datenbank geschlossen), sonst nach 10 s hart.
- Fehler (Server startet nicht, Port, beschädigte Datenbank, neuere Datenbank) als verständliche Meldung mit dem Text des Servers und dem Pfad zum Protokoll.
- `--hintergrund` (Autostart): nur Server und Symbol, kein Fenster. Ein- und ausschalten lässt er sich seit 0.7.0-beta.10 auch in den Einstellungen (ADR 0019).

### Server (kleine, getestete Ergänzungen)

- `LERNPILOT_PORT=auto`: Der gespeicherte Port aus `config.json`, sonst der erste freie aus 8460–8499. Der Port wird gespeichert und bleibt so gleich. Das ist wichtig, weil Offline-Entwürfe und Service Worker an der Adresse hängen. Port 8430 ist nie dabei.
- `POST /api/control/stop`: Nur mit dem Token aus `LERNPILOT_CONTROL`, nur wenn dieses gesetzt ist, und nur von 127.0.0.1. Beendet den Server geordnet.
- **Sicherung vor einer Migration:** Ist das Schema älter als das Programm, schreibt der Server vor dem ersten Migrationsschritt eine Momentaufnahme nach `backups\db\`. Das gilt für jede Installationsart.
- Die bestehenden Schutzregeln bleiben. Ohne `LERNPILOT_HOME` und ohne Produktionsmarkierung verweigert der Server den Standardordner, und Port 8430 bleibt gesperrt.

### Installer (Inno Setup)

- Deutsch. Per Benutzer, also ohne UAC. Feste `AppId`, damit ein neues Setup die Installation erkennt und aktualisiert.
- Aufgaben: Desktop-Verknüpfung (an), beim Anmelden starten (aus), danach starten.
- Vor dem Ersetzen beendet das Setup eine laufende Instanz über `LernPilot.exe --beenden` (wartet auf den Server). Erst dann kopiert es.
- Persönliche Daten sind keine Installationsdateien: Updates fassen sie nie an. Die Deinstallation fragt, ob sie auch gelöscht werden sollen. Standard ist „Nein“.
- Rückweg bei einem fehlgeschlagenen Update: Die Migration läuft in einer Transaktion und hinterlässt bei einem Fehler die alte Datenbank. Davor liegt die Sicherung. Die vorherige Setup-Datei installiert die alte Version wieder. Eine neuere Datenbank lehnt die alte Version mit klarer Meldung ab. Dann „Sicherung wiederherstellen …“ mit der Sicherung vor dem Update.

### Produktidentität

- `product.json` im Repository: Name, Kurzname, Hersteller, Beschreibung, Copyright, `appId` (GUID, bleibt), `dataFolder` (bleibt). Die Version kommt aus `package.json`.
- Daraus lesen der Server, die Web-App (Titel, Manifest, sichtbare Texte über `shared/product.ts`), der Starter (beim Build erzeugte Konstanten) und das Setup (erzeugte `#define`). Umbenennen heißt `product.json` ändern und neu bauen. Technische Kennungen bleiben, damit Installationen, Daten und Sicherungen weiter zueinander passen.
- Das Icon bleibt (`web/public/favicon.ico` mit 16–256 px).

### Paket-Build `tools/package/build.mjs`

1. Quellstand aus Git (nur versionierte Dateien, nie `data-dev`, `test-results`, Importskript, Dokumentation), dazu `dist` aus einem frischen `npm run build`.
2. `npm ci --omit=dev` im Staging, dazu `node.exe` und die Lizenzhinweise. `THIRD-PARTY-NOTICES` wird aus den tatsächlich enthaltenen Paketen erzeugt: Server-Pakete und alle Module im Bundle.
3. Datenschutzprüfung über das ganze Staging. Feste Musterliste (Benutzername, Rechnername, Tailscale-Namen, private IP-Bereiche, E-Mail-Adressen, Windows-Benutzerpfade). Dazu: keine `.db`, `.sqlite`, keine Bilder außer den Icons. Ein Treffer bricht den Build ab.
4. Starter mit `csc.exe` und Icon, Setup mit `ISCC.exe`. Prüfsummen der Ausgabe.

### Speicherplatz bei Bau und Test

Läuft das Systemlaufwerk voll, löscht Windows seine Schattenkopien und damit die Wiederherstellungspunkte und Vorgängerversionen. Schon ab 20 GB freiem Platz abwärts entfernt es ältere Stände. Alle Skripte mit hohem Platzbedarf (Windows- und Docker-Bau, Update-Testpakete, Tests in der Windows-Sandbox) laufen deshalb unter `tools/package/platz.mjs`:

- Ein Lauf startet nur, wenn sein Bedarf zusätzlich zu 30 GB Reserve frei ist, und nur einer zur selben Zeit.
- Der freie Platz wird jede Sekunde gemessen. Ist die Reserve angebrochen, endet der Lauf: seine Prozesse unter Windows und in WSL und die Sandbox, die er geöffnet hat. Andere Prozesse, andere Sandboxen und WSL selbst laufen weiter. Unter Windows zählt dafür neben der Nummer des Elternprozesses auch die Startzeit, weil Windows Nummern neu vergibt; `taskkill /T` träfe sonst im Einzelfall Fremdes.
- Hat Windows währenddessen trotzdem Schattenkopien gelöscht, etwa wegen ihrer Obergrenze, steht das am Ende in der Ausgabe.
- Andere schwere Befehle laufen ebenso: `node tools/package/platz.mjs <GB> <Befehl>`.

### SmartScreen und Signatur

Das Setup ist nicht signiert. Heruntergeladen (mit Zone-Markierung) zeigt Windows „Der Computer wurde durch Windows geschützt“. Starten lässt es sich nur über „Weitere Informationen“ → „Trotzdem ausführen“. Das wird in der Anleitung ehrlich beschrieben, nichts wird umgangen. Abhilfe für später: ein Code-Signing-Zertifikat (OV, etwa 200–400 € im Jahr) oder ein Signierdienst. Ein selbst signiertes Zertifikat hilft gegen SmartScreen nicht.

## Folgen

- Nutzer brauchen weder Node noch Git noch eine Konsole. Updates sind ein neues Setup.
- Der Code bleibt derselbe wie bei einer Installation aus dem Quellcode. Die Ergänzungen (Port automatisch, Beenden mit Token, Sicherung vor der Migration) sind abwärtsverträglich.
- Nicht enthalten: automatische Updates, Mehrbenutzerbetrieb, Zugriff vom Handy (dafür gibt es die Docker-Variante, ADR 0008), Mac und Linux.
