# ADR 0011: Updates in der App

- Status: **angenommen** (18.12.2026, umgesetzt in 0.7.0-beta.3: Variante B mit A als Rückfallweg)
- Ergänzt: ADR 0009 (Release- und Update-Infrastruktur), ADR 0007 (Windows), ADR 0008 (Docker), ADR 0010 (Sicherung)
- Geändert durch: ADR 0016 (öffentliches Repository, keine Anmeldung; ersetzt Punkt 3 und führt Punkt 5 aus)

## Kontext

Ab 0.7.0-beta.3 sollen Tester neue Versionen in der App sehen und unter Windows nach Bestätigung installieren. Das
Release-Repository ist während der geschlossenen Beta privat. Ohne Anmeldung liefert GitHub dort 404, auch für die
Versionsliste. Vorgaben:

- keine eingebauten Zugangsdaten, privaten Schlüssel, Client-Secrets oder gemeinsamen Tokens
- keine Telemetrie
- LernPilot bleibt ohne GitHub-Konto und ohne Internet voll nutzbar
- keine Docker-Socket-Freigabe
- keine Änderung an Windows-Sicherheitsfunktionen
- 0 €

Vorhanden seit beta.1/beta.2:

- signierte Kanal-Manifeste je Release (`manifest-<Kanal>.json` und `.sig`, Ed25519, `server/release.ts`)
- unveränderliche Releases
- ein Setup, das die laufende App geordnet beendet (fail-closed) und die Daten unberührt lässt
- Sicherung beim ersten Start einer neuen Version
- vollständige Sicherungsdatei mit Prüfung
- Wiederherstellen auch aus dem Startfehler

## Entscheidung

1. **Quelle:** Die App liest die Versionsliste über die GitHub-API des Release-Repositorys. Je Kanal zählt nur das
   neueste Release, das das Manifest dieses Kanals trägt. Ein dauerhaftes Release „kanaele“ mit ersetzten Dateien
   (Konzept 4) entfällt, weil Releases unveränderlich sind. Schlägt eine Prüfung fehl, wird für diesen Kanal nichts
   angeboten. Ein älteres Manifest ist kein Ersatz, denn das wäre die Tür für Wiederholungen alter Freigaben.
2. **Prüfung** wie ADR 0009, mit `verifyManifest`:
   - Signatur
   - App-Kennung
   - Kanal
   - Freigabenummer mindestens so hoch wie die zuletzt angenommene
   - kein Downgrade
   - `minFrom`

   Das Ablaufdatum gilt nur für ein Angebot. Eine abgelaufene Freigabe der installierten Version ist kein Fehler.
3. **Zugang, solange privat (Variante B):** eine GitHub App der Organisation.
   - Rechte: nur „Contents: Read-only“, installiert nur auf dem Release-Repository, ohne Webhook.
   - Anmeldung per Gerätecode (Device Flow). Eingebaut ist nur die öffentliche Client-ID.
   - Der Zugang ist das, was App *und* Nutzer lesen dürfen. Er läuft nach 8 Stunden ab und wird ohne Geheimnis
     erneuert; nach 6 Monaten ohne Nutzung ist er weg.
   - Gespeichert in `updates/github-anmeldung.json` im Datenordner, außerhalb der Datenbank. Damit steht er in keiner
     Sicherung, keiner Sicherungsdatei, keinem Export und keinem Protokoll.
   - „Verbindung trennen“ löscht die Datei und verlinkt die Seite, auf der man die App bei GitHub entzieht.
   - Entzogene oder abgelaufene Anmeldung: Hinweis „neu verbinden“, nichts sonst.
   - Der Zugang geht nur an `api.github.com`, nie an die Speicher-Hosts. Weiterleitungen nur zu GitHub-Hosts.
   - **Windows:** Die beiden Token sind mit DPAPI an das Windows-Konto gebunden (Vorgabe vom 21.12.2026).
     Node.js hat keinen Zugriff auf DPAPI; der Starter bekommt sie über die Standardeingabe
     (`LernPilot.exe --schuetzen` / `--entschuetzen`, `ProtectedData` aus .NET), nie auf der Befehlszeile. Offen lesbar
     bleiben Kontoname und Zeitpunkte. Kein zusätzliches Paket, kein eigener Schlüssel. Es schützt eine kopierte Datei
     oder einen kopierten Datenordner und gegen andere Konten, nicht gegen Programme unter demselben Konto.
   - **Docker:** eine Datei mit Rechten 0600 für den Benutzer des Containers. Ein Schlüssel im selben Volume würde
     nichts zusätzlich schützen, Docker Secrets sind nur lesbar und passen nicht zu einem Zugang, der sich erneuert.
   - Geht der Schutz nicht (DPAPI schlägt fehl, keine Dateirechte im Datenordner), wird der Zugang nicht gespeichert und
     die Oberfläche sagt das. Ist er nicht lesbar (anderer PC, anderes Konto): „neu verbinden“.
   - Entzug: Wer als Mitarbeiter des Beta-Repositorys entfernt wird, bekommt mit bestehendem und erneuertem Zugang
     nichts mehr. Tester nie als Mitglied der Organisation aufnehmen: Mitglieder haben dort Lesezugriff (`default_repository_permission: read`),
     auch nach dem Entfernen beim Repository.
4. **Rückfallweg (Variante A), dauerhaft:** Link zur Release-Seite und „Heruntergeladenes Update prüfen“. Ausgewählt
   werden Setup, `manifest-<Kanal>.json` und `.sig`; danach gelten dieselben Prüfungen und dieselbe Installation.
5. **Öffentlich später:** Ist das Repository öffentlich, geht dieselbe Abfrage ohne Anmeldung. Die Verbindung wird
   dann nicht mehr angeboten. Kanäle bleiben Manifeste je Kanal. Eine Codesignatur kommt als zusätzliche Prüfung des
   Setups dazu (ADR 0009, Punkt 9), ohne Umbau.
6. **Windows-Installation über den Starter, nicht den Server.** Der Server läuft in einem Job-Objekt des Starters und
   endet mit ihm, ein vom Server gestartetes Setup würde mitbeendet. Ablauf:
   - Der Server lädt das Setup nach `updates\` und prüft Größe und SHA-256.
   - Vor der Installation wartet die App, bis alle Einträge gespeichert sind. Der Server schreibt eine Sicherung und
     prüft sie.
   - Der Server vermerkt die Installation in `updates/status.json` und meldet dem Starter auf dem bestehenden
     Ausgabekanal Dateiname und SHA-256. Beides nimmt er aus einem signierten Manifest, das er dafür neu prüft, nie aus
     der Statusdatei allein: Angebot und geladene Setups liegen dort als signierte Bytes.
   - Laden und Installieren nimmt der Server nur direkt am PC an (Loopback, kein Proxy-Header) und nur von einer Seite
     genau dieses Servers (Origin gleich Schema, Host und Port).
   - Der Starter schließt zuerst die App-Fenster, solange der Server noch läuft, damit deren letzte Änderungen noch
     ankommen; was nicht mehr ankommt, bleibt als Entwurf im Browserprofil und wird nach dem Neustart gesendet. Dann
     beendet er den Server, prüft die SHA-256 selbst noch einmal, hält die Datei dabei gegen Ändern gesperrt, bis
     Windows sie gestartet hat, und startet das Setup sofort mit `/SILENT /NEUSTART /LOG`.
   - Das bestehende Setup beendet die App geordnet und startet sie mit `/NEUSTART` wieder.
   - Beim Start vergleicht der Server die Zielversion mit der eigenen und meldet das Ergebnis.
7. **Rückweg:** Vor der Installation lädt die App auch das Setup der installierten Version, geprüft mit deren
   signiertem Manifest. Beide bleiben in `updates\`, ältere werden gelöscht. Das gilt auch beim Wechsel von Beta auf
   Stabil: Das Setup einer Version, die hier lief, bleibt gültig, auch wenn die Installation deren Kanal nicht mehr
   annimmt. „Vorherige Version wieder installieren“
   nutzt das vorige Setup. Bei gleichem Schema bleiben die Daten; sonst kommt vorher die geprüfte Sicherung von vor dem
   Update zurück. Bei Startfehlern gilt das bestehende Wiederherstellen.
8. **Docker:** dieselbe Prüfung und derselbe Hinweis. Die Befehle für `docker load` und `docker compose up -d` stehen
   zum Kopieren da. Kein Download des Abbilds, kein Socket, kein Selbst-Update.
9. **Automatische Suche** höchstens einmal am Tag, nie beim Start. Sie ist erst aktiv, wenn der Nutzer einmal
   zugestimmt hat, und ist abschaltbar. Gesendet werden nur anonyme GETs, mit Anmeldung zusätzlich der Zugang des
   Nutzers. Eine Installation aus dem Quellcode (`local`) bekommt keine Update-Funktion.

## Verworfene Wege

| Weg | Grund |
|---|---|
| Fein granularer persönlicher Token je Tester | ca. 10 Schritte bei GitHub je Tester, Ablauf höchstens 1 Jahr, Freigabe durch die Organisation nötig; die Geräteanmeldung ist einfacher bei gleich engem Recht |
| OAuth App | braucht für private Repositories den Bereich `repo`, also Zugriff auf alle privaten Repositories des Nutzers |
| Öffentliches Repository nur für Manifeste | macht Versionen und Änderungen öffentlich, das ist noch nicht freigegeben |
| Setup aus dem Server starten | würde mit dem Server beendet (Job-Objekt), siehe 6 |
| Selbst-Update im Container | braucht den Docker-Socket |
| „Beim Beenden installieren“ | nach dem Review entfallen: Die Sicherung wäre beim Vormerken entstanden, nicht beim Beenden, und Einträge aus dieser Zeit fehlten darin; ein abgebrochenes Setup wäre beim nächsten Beenden still erneut gelaufen. „Später“ und „Jetzt installieren“ reichen. |

## Folgen

- Tester brauchen für Updates aus der App ein GitHub-Konto mit Leserecht auf dem Release-Repository. Ohne Konto bekommen
  sie die Dateien für den Rückfallweg getrennt, denn das Repository ist privat.
- Der Herausgeber legt die GitHub App einmal an. Ihre Client-ID kommt in `product.json` (`release.githubAppClientId`).
- Die Update-Funktion gibt es erst ab beta.3. Der Schritt beta.2 → beta.3 läuft noch wie bisher über das Setup.
- Wer an das Benutzerkonto kommt, kann auch das Programm im Benutzerordner ersetzen. Die Prüfungen schützen deshalb
  vor manipulierten Downloads und Dateien, nicht vor Schadsoftware, die schon unter dem Konto läuft.
- Wird ein Setup mittendrin hart abgebrochen (Stromausfall), kann das Programm unvollständig sein; die Daten bleiben
  unberührt. Das geladene Setup bleibt in `updates\` und schließt die Installation ab (UPDATE-UND-SICHERUNG.md).
- Die Release-Signatur bleibt Ed25519 (ADR 0009). Ein Wechsel auf ein Post-Quanten-Verfahren wäre eine eigene
  Schlüsselrotation mit Übergangszeit, keine Änderung dieser Entscheidung.
