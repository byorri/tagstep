# Tagstep auf dem eigenen Server (Docker)

Für alle, die schon einen Server mit Docker betreiben (Heimserver, NAS, Mini-PC) und Tagstep von mehreren
Geräten und von unterwegs nutzen möchten. Für einen einzelnen Windows-PC ist die Windows-App einfacher
(`INSTALLATION-WINDOWS.md`). Beide haben denselben Funktionsumfang.

**Windows blockiert das Setup?** (Fehler 4551, „Intelligente App-Steuerung“): Bitte dafür keine
Schutzfunktion ausschalten. Ob Tagstep dort mit Docker Desktop läuft, ist noch nicht auf einem echten Windows-PC geprüft, eine
Anleitung zum Ausprobieren steht unter [Windows-PC mit Docker Desktop](#windows-pc-mit-docker-desktop).

Das Image gibt es noch nicht in einer öffentlichen Registry, sondern als Datei zum Laden (`docker load`).

## Was du brauchst

- Docker Engine 24 oder neuer mit Compose v2 (`docker compose version`). Das gibt es auch über Portainer,
  Synology Container Manager, QNAP Container Station und Unraid (Compose-Plugin).
- Einen Rechner mit AMD64 oder ARM64 (zum Beispiel Raspberry Pi 4/5 mit 64-Bit-System).
- Etwa 100 MB Arbeitsspeicher und Platz für deine Einträge und Bilder samt Sicherungen.

## Installieren

1. Das Image von der Seite [Releases](https://github.com/byorri/tagstep/releases) laden, als Datei für die Bauart deines
   Rechners: `lernpilot-0.7.0-beta.10-amd64.tar` (die meisten PCs und NAS mit Intel oder AMD) oder
   `lernpilot-0.7.0-beta.10-arm64.tar` (Raspberry Pi 4/5, NAS mit ARM-Prozessor). Welche du
   brauchst, zeigt `uname -m` (`x86_64` = amd64, `aarch64` = arm64).

   ```sh
   docker load -i lernpilot-0.7.0-beta.10-amd64.tar
   ```

2. Einen Ordner anlegen, zum Beispiel `lernpilot/`, und `docker-compose.yml` aus demselben Release hineinlegen. Optional auch
   `env.example`, umbenannt in `.env`.
3. Starten:

   ```sh
   docker compose up -d
   docker compose logs lernpilot
   ```

   Im Protokoll steht beim ersten Start:

   ```
   Noch kein Passwort festgelegt. Einrichtungscode für die erste Anmeldung: ABCD-EFGH-JKLM
   ```

4. Im Browser `http://localhost:8430` öffnen, auf dem Server selbst oder über einen Zugang wie unten. Den
   Einrichtungscode und dein neues Passwort eingeben. Danach ist der Code ungültig. Bis dahin gilt er bis zum
   nächsten Neustart (dann gibt es einen neuen).

   Haben andere Personen ein eigenes Konto auf diesem Server, öffne dort `http://127.0.0.1:8430` statt `localhost`.
   Zu `localhost` gehört eine zweite Adresse, die Docker nicht belegt. Dort könnte ein fremdes Programm antworten.

Mit Portainer: unter *Stacks → Add stack* den Inhalt von `docker-compose.yml` einfügen und die Werte aus `.env`
als *Environment variables* eintragen. Der Einrichtungscode steht unter *Containers → lernpilot → Logs*.

## Zugriff von anderen Geräten

Standardmäßig ist Tagstep nur auf dem Server selbst erreichbar (`127.0.0.1`). Das ist Absicht: Erst wenn du einen
der folgenden Wege wählst, kommen andere Geräte heran. Ohne Passwort kommt niemand hinein, auch nicht im Heimnetz.

**Über Tailscale (empfohlen für unterwegs, ohne offene Ports).** Auf dem Server Tailscale installieren und Tagstep
im eigenen Tailnet mit HTTPS freigeben:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8430
```

Dann ist Tagstep unter `https://<server>.<tailnet>.ts.net` erreichbar. Namen unter `*.ts.net` sind schon erlaubt.

**Über einen Reverse-Proxy mit HTTPS** (Caddy, Traefik, Nginx Proxy Manager, Synology-Reverse-Proxy). Der Proxy
leitet an `http://127.0.0.1:8430` weiter (oder im selben Docker-Netz an `http://lernpilot:8080`). In `.env` den
Namen erlauben:

```
LERNPILOT_ALLOWED_HOSTS=lernpilot.example.org
```

Der Proxy muss den Host-Header unverändert weitergeben und `X-Forwarded-Proto: https` setzen. Das ist bei den
genannten Proxys Standard. Bitte nicht ohne zusätzlichen Schutz offen ins Internet stellen. Tailscale oder ein VPN
sind sicherer.

**Im Heimnetz ohne Proxy** (nur unverschlüsselt):

```
LERNPILOT_BIND=0.0.0.0
LERNPILOT_ALLOWED_HOSTS=192.168.1.20,server.fritz.box
```

Ohne HTTPS funktionieren Bilder einfügen und das Arbeiten ohne Verbindung nicht (das ist eine Vorgabe der Browser),
und das Passwort geht unverschlüsselt durchs Netz.

Erscheint statt Tagstep nur `{"error":"Unbekannter Hostname"}`, fehlt der Name in `LERNPILOT_ALLOWED_HOSTS`.
Das Protokoll nennt den abgelehnten Namen.

## Daten und Sicherungen

Alles liegt im Volume `lernpilot-data` (im Container `/data`):

| Pfad | Inhalt |
|---|---|
| `/data/lernpilot.db` | die Datenbank (Einträge, Versionen, Einstellungen) |
| `/data/files/` | Bilder und Anhänge |
| `/data/backups/` | automatische Sicherungen (stündlich, wenn sich etwas geändert hat) |
| `/data/config.json` | weitere Einstellungen (optional) |

Die Daten bleiben bei `docker compose down`, beim Neuerstellen des Containers und bei Updates erhalten. Gelöscht
werden sie nur mit `docker compose down -v` oder `docker volume rm`.

**Wichtig:** Das Datenvolume muss auf einer lokalen Festplatte des Servers liegen, nicht auf einer Netzfreigabe
(NFS, SMB). SQLite braucht zuverlässige Dateisperren. Ein NAS ist gut als *zusätzliches Sicherungsziel*.

**Eigener Ordner statt Volume** (zum Beispiel, um die Daten direkt im Dateisystem zu sehen):

```yaml
    volumes:
      - /pfad/zu/lernpilot-daten:/data
```

Der Ordner muss dem Benutzer gehören, unter dem der Container läuft (Standard uid 1000):
`sudo chown -R 1000:1000 /pfad/zu/lernpilot-daten`. Oder `user:` in `docker-compose.yml` passend setzen.

**Zusätzliches Sicherungsziel** (USB-Platte, NAS-Freigabe):

```yaml
    environment:
      LERNPILOT_BACKUP_TARGETS: /sicherung
    volumes:
      - lernpilot-data:/data
      - /mnt/nas/lernpilot-sicherung:/sicherung
```

Mehrere Ziele mit `;` trennen. Unter *Einstellungen → Daten und Sicherung* zeigt Tagstep, wann jedes Ziel zuletzt
erfolgreich war. Die Ziele lassen sich dort nur ansehen, nicht ändern.

## Update

Ob es eine neue Version gibt, zeigt Tagstep unter *Einstellungen → Version und Updates*, wenn du dort suchst oder
die tägliche Suche erlaubst, samt den Befehlen mit dem passenden Dateinamen. Aktualisieren musst du selbst:
Tagstep hat keinen Zugriff auf Docker und braucht ihn nicht. Die neue Datei liegt unter
[Releases](https://github.com/byorri/tagstep/releases), ein GitHub-Konto ist nicht nötig.

```sh
docker load -i lernpilot-<neue Version>-amd64.tar
docker compose up -d
```

Jede Datei bringt neben ihrer Version auch das Tag `lernpilot:beta` mit, und das nimmt `docker-compose.yml`, solange
in `.env` kein `LERNPILOT_IMAGE` steht. Wer eine feste Version möchte, trägt sie dort ein
(`LERNPILOT_IMAGE=lernpilot:0.7.0-beta.10`) und ändert sie bei jedem Update. Bis 0.7.0-beta.1 stand sie in der
Vorlage `env.example`; wer sie übernommen hat, setzt sie auf die neue Version oder löscht die Zeile.

**Datei prüfen (freiwillig):** `sha256sum lernpilot-<neue Version>-amd64.tar` muss den Wert ergeben, der in `SHA256SUMS`
neben dem Dateinamen steht.

Beim ersten Start der neuen Version legt Tagstep automatisch `backups/db/lernpilot-<Zeit>-vor-<Version>.sqlite`
an und passt dann die Datenbank an. Schlägt das fehl, bleibt die Datenbank unverändert.

**Einmalig beim Update von 0.7.0-beta.1:** Deren `docker-compose.yml` nennt fest `lernpilot:0.7.0-beta.1` und
startet nach `docker load` weiter die alte Version. Darum die neue `docker-compose.yml` aus dem Release laden und die
alte ersetzen. Hast du die alte angepasst (etwa ein USB-Sicherungsziel), ändere dort nur die Zeile `image:` auf
`image: ${LERNPILOT_IMAGE:-lernpilot:beta}`. Ab beta.2 ist das nicht mehr nötig.

**Aus LernPilot wurde Tagstep:** Ab 0.7.0-beta.4 heißt die App Tagstep. Image, Dienst, Container, Volume, Dateinamen und die
Variablen `LERNPILOT_…` heißen bewusst weiter wie bisher, damit das Update deine Daten findet. An `docker-compose.yml` und
`.env` ist nichts zu ändern.

Welche Version läuft, zeigt `http://localhost:8430/api/health` im Browser (Port wie in deiner `.env`).

**Zurück zur alten Version:** in `.env` `LERNPILOT_IMAGE=lernpilot:<alte Version>` setzen, `docker compose up -d`.
Startet sie mit „Datenbank ist neuer …“, den Stand von vor dem Update wiederherstellen (nächster Abschnitt).

## Sichern und wiederherstellen

Am einfachsten in Tagstep selbst, unter *Einstellungen → Daten und Sicherung*:

- **Sicherungsdatei herunterladen:** eine Datei mit allen Mitschriften, Bildern, Anhängen, Fragen, Wiederholungen,
  Versionen und Einstellungen. Sie passt auf jede Installation, also auch von Docker in die Windows-App und
  zurück. Sie ist nicht verschlüsselt und enthält weder Passwort noch Anmeldungen.
- **Wiederherstellen …:** wählt eine automatische Sicherung, eine Sicherung von vor einem Update oder eine
  Sicherungsdatei, prüft sie, bevor sich etwas ändert, und sichert vorher den jetzigen Stand. Danach lässt sich das
  mit „Rückgängig machen“ zurücknehmen, auch später noch.

Startet Tagstep nicht mehr, geht es auch ohne die App (der Container muss dafür gestoppt sein):

```sh
docker compose stop lernpilot
docker compose run --rm lernpilot node scripts/restore.ts /data/backups
docker compose start lernpilot
```

Ohne weitere Angabe wird der neueste Stand genommen. Für einen bestimmten Stand den Dateinamen anhängen:

```sh
docker compose run --rm lernpilot ls /data/backups/db
docker compose run --rm lernpilot node scripts/restore.ts /data/backups lernpilot-2026-12-17T08-00-00Z.sqlite
```

Der bisherige Stand bleibt als Sicherheitskopie im Datenordner, das Passwort bleibt wie es ist. Aus einem
zusätzlichen Sicherungsziel geht es genauso (`/sicherung` statt `/data/backups`).

## Passwort vergessen

Ein neues Passwort legst du auf dem Rechner fest, auf dem der Container läuft. Das alte brauchst du dafür nicht. Über die
Webseite geht es absichtlich nicht. Welcher Befehl passt, hängt davon ab, ob der Container läuft.

**Der Container läuft** (die Anmeldeseite ist erreichbar): Ein Neustart ist nicht nötig.

```sh
docker exec -it lernpilot node scripts/passwort.ts
```

Ohne Terminal geht es auch über die Konsole des Containers: in Docker Desktop den Container `lernpilot` öffnen und **Exec**
wählen, auf dem NAS in der Container-Verwaltung das Terminal des Containers. Dort nur `node scripts/passwort.ts` eingeben.

**Der Container ist gestoppt:** `docker exec` braucht einen laufenden Container und meldet dann „is not running“. Entweder zuerst
starten (`docker compose start lernpilot`) und den Befehl oben nehmen. Oder, wenn er gestoppt bleiben soll, im Ordner mit der
`docker-compose.yml`:

```sh
docker compose run --rm lernpilot node scripts/passwort.ts
docker compose start lernpilot
```

Ohne Docker Compose nimmst du denselben Datenordner und dasselbe Image wie der gestoppte Container:

```sh
docker run --rm -it --volumes-from lernpilot <Image> node scripts/passwort.ts
```

Das Programm fragt zweimal nach dem neuen Passwort und zeigt die Eingabe nicht an. Abbrechen geht mit Strg+C, dann ändert sich
nichts. Schreibe das Passwort nie mit in den Befehl: Dort stünde es im Verlauf des Terminals.

Einträge, Bilder, Versionen und Sicherungen bleiben unverändert. Alle Geräte werden abgemeldet und melden sich mit dem neuen
Passwort wieder an. Was ein Gerät noch nicht gesendet hat, bleibt dort und wird nach der Anmeldung gesendet.

- **„gehören dem Benutzer mit der Nummer …“:** Das Programm läuft als anderer Benutzer als Tagstep. Den genannten Zusatz
  ergänzen, zum Beispiel `docker exec -it -u 1000 lernpilot node scripts/passwort.ts`.
- **Notfalllösung von Hand:** Falls der Weg nicht geht, einen zweiten Container mit einem neuen, leeren Volume einrichten, dort
  mit dem Einrichtungscode ein Passwort festlegen und erst danach die letzte Sicherung
  [wiederherstellen](#sichern-und-wiederherstellen). Was nach dieser Sicherung geschrieben wurde, fehlt dann. Das alte Volume behalten, bis alles kontrolliert ist.

## Anmeldung gesperrt

Nach zehn falschen Passwörtern nimmt Tagstep 15 Minuten lang keins mehr an. Geräte, die sich mit dem jetzigen Passwort schon einmal
angemeldet haben, betrifft das nur, wenn die Fehlversuche von ihnen selbst kamen. Mit dem Anmeldecode geht es sofort. Er steht so lange
im Container:

```sh
docker exec lernpilot cat /data/anmeldecode.txt
```

Nach einem abgewiesenen Versuch zeigt die Anmeldeseite ein Feld dafür. Der Code ersetzt das Passwort nicht. Kommen die Versuche nicht von
dir, kann jemand anderes die Seite erreichen: Prüfe dann, an welche Adresse der Port in `docker-compose.yml` gebunden ist.

## Windows-PC mit Docker Desktop

Zum Ausprobieren, wenn Windows das Setup blockiert. Tagstep läuft dann in Docker und wird im Browser
benutzt. Daten bleiben auf deinem PC. **Dieser Weg ist noch nicht auf einem echten Windows-PC geprüft.** Klemmt etwas,
melde es bitte wie in [FEEDBACK.md](FEEDBACK.md) beschrieben.

1. [Docker Desktop](https://www.docker.com/products/docker-desktop/) installieren (für private Nutzung und Ausbildung
   kostenlos; das Setup ist von Docker signiert und braucht einmal Adminrechte). Docker Desktop starten und warten,
   bis unten links „Engine running“ steht.
2. Aus der Release-Seite `lernpilot-0.7.0-beta.10-amd64.tar` und `docker-compose.yml` in einen neuen Ordner laden,
   zum Beispiel `Dokumente\Tagstep-Docker`. (Windows-PCs mit ARM-Prozessor, etwa Snapdragon: die `arm64`-Datei.)
3. Den Ordner im Explorer öffnen, oben in die Adresszeile `powershell` tippen und Enter drücken. In das blaue
   Fenster diese eine Zeile einfügen (Rechtsklick) und Enter drücken:

   ```powershell
   docker load -i lernpilot-0.7.0-beta.10-amd64.tar; docker compose up -d
   ```

   Das ist der einzige Befehl. Alles Weitere geht in Docker Desktop mit der Maus.
4. In Docker Desktop links auf **Containers**, dann auf **lernpilot** klicken. Unter *Logs* steht der
   Einrichtungscode. Oben neben dem Namen auf **8430:8080** klicken: Tagstep öffnet sich im Browser
   (`http://localhost:8430`). Code und neues Passwort eingeben.
5. Tipp: In Edge über *… → Apps → Diese Website als App installieren* bekommt Tagstep ein eigenes Fenster und
   eine Verknüpfung im Startmenü.

Tagstep startet mit Docker Desktop. Soll es nach dem Anmelden bei Windows sofort da sein: in Docker Desktop unter
*Settings → General* „Start Docker Desktop when you sign in“ einschalten.

**Update:** die neue Datei in denselben Ordner laden und dort wieder eine Zeile ausführen, mit dem neuen
Dateinamen: `docker load -i lernpilot-<neue Version>-amd64.tar; docker compose up -d`. Vorher sichert Tagstep
automatisch. Beim Update von 0.7.0-beta.1 einmalig auch die neue `docker-compose.yml` mitladen und die alte
überschreiben, sonst startet weiter beta.1 (siehe [Update](#update)).

**Sichern und Wiederherstellen** gehen in Tagstep unter *Einstellungen → Daten und Sicherung*. Mit der
Sicherungsdatei ziehen deine Notizen auch zwischen Docker und der Windows-App um, in beide Richtungen.

Ein zusätzliches Sicherungsziel auf einem USB-Laufwerk bindest du in `docker-compose.yml` mit Windows-Pfad ein, zum
Beispiel `- E:/Tagstep-Sicherung:/sicherung` (siehe oben).

Für diesen Weg muss keine Schutzfunktion von Windows ausgeschaltet oder umgangen werden: Docker Desktop ist signiert,
und Tagstep kommt als Image, nicht als Programm oder Skript.

## Hinweise zu einzelnen Systemen

- **Synology (Container Manager):** *Projekt → Erstellen*, Pfad zum Beispiel `/volume1/docker/lernpilot`,
  `docker-compose.yml` hochladen. Für einen eigenen Datenordner: Ordner anlegen, dann per SSH
  `sudo chown -R 1000:1000 /volume1/docker/lernpilot/daten`.
- **Unraid:** Compose-Plugin verwenden. Daten auf den Cache-Pool legen (`/mnt/cache/appdata/lernpilot`), nicht unter
  `/mnt/user/…`. Unraid-Freigaben nutzen sonst den Standardbenutzer: `user: "99:100"` setzen.
- **QNAP (Container Station):** *Anwendung erstellen*, Inhalt von `docker-compose.yml` einfügen.
- **Raspberry Pi:** 64-Bit-Raspberry-Pi-OS. Das Image enthält ARM64.

## Sicherheit in Kürze

- Läuft ohne root (uid 1000), mit schreibgeschütztem Dateisystem und ohne Linux-Sonderrechte. Nur `/data` ist
  beschreibbar.
- Nach außen erreichbar nur, wenn du es in `docker-compose.yml` einstellst. Immer mit Passwort. Nach zehn
  Fehlversuchen müssen unbekannte Geräte 15 Minuten warten ([Anmeldung gesperrt](#anmeldung-gesperrt)).
- Die erste Einrichtung geht nur mit dem Einrichtungscode aus dem Protokoll.
- Ein vergessenes Passwort lässt sich nur auf dem Docker-Rechner ersetzen. Wer dort Container bedienen darf, kann das und kommt
  auch an die Daten.
- Der Server verbindet sich nur mit GitHub, und nur, wenn du nach Updates suchst (von Hand oder automatisch). Keine
  Cloud- oder KI-Dienste, keine Telemetrie. Kopierst du Text mit Bildern von einer Webseite in einen Eintrag, lädt dein
  Browser diese Bilder von dort.
- Lizenzen: Node.js unter `/app/LIZENZEN/Node.js.txt`, Tagstep unter `/app/LIZENZEN/Tagstep.txt`, alle weiteren Pakete unter `/app/dist/lizenzen.txt`
  (`docker compose exec lernpilot cat /app/dist/lizenzen.txt`), für das Basis-Image `node:24-alpine` (Alpine Linux)
  unter `/app/LIZENZEN/Basis-Abbild/`. Den Quellcode dazu enthalten die beiden `…-quellen.tar` im selben Release.

## Probleme

| Meldung | Ursache und Abhilfe |
|---|---|
| `In den Datenordner /data darf dieses Programm nicht schreiben` | Rechte des Ordners: `chown` wie oben oder `user:` anpassen |
| `Tagstep läuft schon mit diesem Datenordner` | Ein zweiter Container nutzt dasselbe Volume. Nur einer pro Datenordner. |
| `Datenbank ist neuer …` | Ein älteres Image auf neueren Daten: neueres Image verwenden oder wiederherstellen |
| Seite zeigt `Unbekannter Hostname` | Name in `LERNPILOT_ALLOWED_HOSTS` eintragen |
| Container `unhealthy` | `docker compose logs lernpilot` lesen |
