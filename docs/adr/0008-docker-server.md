# ADR 0008: Selbst gehostete Server-Version als Docker-Container

- Status: angenommen (17.12.2026)
- Ergänzt: ADR 0007 (Windows-Beta)

## Kontext

Neben der installierbaren Windows-App soll es eine zweite offizielle Betriebsart geben: LernPilot auf einem eigenen
Server (Heimserver, NAS) als Docker-Container, erreichbar von mehreren Geräten und von unterwegs. Die Vorgaben:
dieselbe Codebasis, derselbe Funktionsumfang, möglichst dieselbe Oberfläche, und keine plattformspezifischen
Sonderlösungen für Unraid, Synology, QNAP oder Portainer.

LernPilot ist schon ein Server mit Browser-Oberfläche (Fastify, React, SQLite über `node:sqlite`). Die
Windows-App startet genau diesen Server versteckt und öffnet ein Fenster dazu. Ein Container ist also nur eine
dritte Art, denselben Server zu starten.

## Entscheidung

Ein Image aus demselben Quelltext. Der Unterschied liegt nur in Umgebungsvariablen. `LERNPILOT_DEPLOYMENT=docker`
ändert nur Hinweistexte (wo wiederherstellen, wo das Protokoll liegt) und schaltet den Einrichtungscode ein. Es gibt
keine Codezweige mit anderem Funktionsumfang.

| Thema | Lösung |
|---|---|
| Image | `node:24-alpine`. Build in zwei Stufen auf der Build-Plattform. Die letzte Stufe kopiert nur Dateien (kein `RUN`): AMD64 und ARM64 entstehen ohne Emulation, weil die vier Laufzeitpakete reines JavaScript sind. |
| Rechte | Läuft als uid 1000 (`node`), `read_only`, `cap_drop: ALL`, `no-new-privileges`. Nur `/data` ist beschreibbar, `/tmp` liegt im RAM. Kein Start als root, kein `chown` beim Start. Andere uid (zum Beispiel Unraid 99:100) über `user:` in Compose. |
| Daten | Ein Volume für `/data`: Datenbank, Bilder, Sicherungen (`/data/backups`), `config.json`. Ein benanntes Volume ist Standard, weil es überall geht (auch in Portainer-Stacks ohne Dateipfade) und die Rechte aus dem Image übernimmt. Ein eigener Ordner (Bind-Mount) ist beschrieben. |
| SQLite | WAL, `synchronous=FULL`, wie bisher. Die Datenbank muss auf einem lokalen Dateisystem liegen. NFS und SMB sind für `/data` nicht erlaubt (Sperren und WAL sind dort unzuverlässig, siehe ADR 0007). Ein NAS dient nur als zusätzliches Sicherungsziel. Beim Synology-NAS ist das eigene Volume lokal (btrfs/ext4). Bei Unraid gehört `/data` auf den Cache-Pool (`/mnt/cache/appdata/...`), nicht auf `/mnt/user` (FUSE). |
| Gleichzeitig | Ein Container pro Datenordner. Außerhalb von Windows ist die Sperre gegen einen zweiten Server SQLites Sperre auf `server.lock.sqlite` im Datenordner. Sie gilt auch für einen zweiten Container auf demselben Volume. Ein Socket-Name wäre pro Netzwerk-Namespace unsichtbar. Mehrere Geräte gleichzeitig: wie bisher Revisionen mit Konfliktkopien. |
| Sicherungen | Unverändert stündlich nach `/data/backups`. Zusätzliche Ziele über `LERNPILOT_BACKUP_TARGETS` (Pfade im Container, mit `;` getrennt, als Volumes eingebunden). In der App sind sie dann nur sichtbar, nicht änderbar: Wohin der Server schreibt, legt nur der Betreiber fest. |
| Updates | Neues Image-Tag, `docker compose up -d`. Vor jeder Migration und bei jedem Versionswechsel legt der Server `backups/db/lernpilot-<Zeit>-vor-<Version>.sqlite` an (ADR 0007). Die Migration läuft in einer Transaktion. Eine ältere Version verweigert eine neuere Datenbank. Rückweg: altes Tag und diesen Stand wiederherstellen. |
| Wiederherstellen | `docker compose stop`, dann `docker compose run --rm lernpilot node scripts/restore.ts /data/backups [<Stand>]`, dann `docker compose start`. `restore.ts` prüft die Sperre im Datenordner. |
| Gesundheit | `HEALTHCHECK` mit `scripts/healthcheck.mjs` auf `/api/health`. `init: true` und `stop_grace_period: 40s`, damit die Sicherung beim Beenden fertig wird. |
| Ersteinrichtung | Bisher nur direkt am PC über localhost. Im Container kommt jeder Browser über das Docker-Netz. Darum erzeugt der Server, solange kein Passwort gesetzt ist, bei jedem Start einen Einrichtungscode (60 Bit, ohne verwechselbare Zeichen). Er steht im Protokoll und in `/data/einrichtungscode.txt` (Rechte 600). Wer ihn kennt, kann von außen das erste Passwort setzen. Der Vergleich ist zeitkonstant, Fehlversuche werden wie beim Login gebremst (10 pro 15 min), danach wird die Datei gelöscht. Seit ADR 0017 gilt der Code in jeder Betriebsart, und falsche Codes werden nicht mehr gebremst. |
| Zugriff | Standardmäßig ist der Port nur an `127.0.0.1` des Servers gebunden. Es gibt also keinen offenen Zugang, auch nicht im Heimnetz, solange der Betreiber das nicht ausdrücklich ändert (`LERNPILOT_BIND=0.0.0.0`). Immer gelten das Passwort, die Hostnamen-Prüfung (localhost, `*.ts.net`, `LERNPILOT_ALLOWED_HOSTS`), die Same-Site-Prüfung für Schreibzugriffe und die CSP. |
| HTTPS | Macht der Reverse-Proxy (Caddy, Traefik, Nginx Proxy Manager, Synology) oder Tailscale (`tailscale serve` auf dem Host). Das Sitzungs-Cookie wird `Secure`, wenn `X-Forwarded-Proto: https` ankommt. `trustProxy` bleibt aus: Die Login-Bremse zählt dann pro Proxy-Adresse, ist also strenger, nie schwächer. |
| Konfiguration | `LERNPILOT_ALLOWED_HOSTS`, `LERNPILOT_BACKUP_TARGETS`, `TZ` (bestimmt „heute“), Port und Bindung in Compose. `config.json` im Volume gilt weiter. |
| Ressourcen | Ein Node-Prozess, im Leerlauf etwa 60–90 MB RAM. Das Image ist etwa 60 MB komprimiert. |

### Plattformen

Compose-Datei nach Compose-Spezifikation ohne Erweiterungen. Portainer (Stacks), Synology Container Manager
(Projekt), QNAP Container Station (Anwendung) und Unraid (Compose-Plugin) lesen sie direkt. Unterschiede sind nur
Pfade und uid. Sie stehen in der Anleitung, im Code gibt es dafür nichts Eigenes.

### Verteilung und Versionen (nur geprüft, nicht eingerichtet)

- Tags nach SemVer: `0.7.0-beta.1` (unveränderlich), später `0.7.0`, `0.7` und `latest` nur für freigegebene
  Versionen. Labels nach OCI (`org.opencontainers.image.version`, `revision`).
- Ein Build für beide Plattformen: `docker buildx build --platform linux/amd64,linux/arm64 --push -t <registry>/lernpilot:<version> .`
- Registry: GitHub Container Registry (`ghcr.io`, privat möglich, im GitHub-Konto enthalten) oder eine eigene.
  Pakete bleiben privat, bis die Veröffentlichung freigegeben ist. Bis dahin geht die geschlossene Beta als Datei
  (`docker save`, beim Empfänger `docker load`).
- Später möglich: Signatur mit cosign, SBOM (`docker buildx build --sbom=true`).

### Lizenzpflichten des Basis-Abbilds (Nachtrag 18.12.2026, ab 0.7.0-beta.2)

Das Basis-Abbild bringt Alpine-Pakete unter GPL-2.0 und LGPL-2.1 mit (BusyBox, apk-tools, Alpine-Basis, GCC-Laufzeit,
musl-utils, scanelf). Wer das Abbild weitergibt, muss Lizenztext und vollständigen Quellcode genau dieser Versionen
mitgeben. `tools/package/docker.mjs` nagelt darum die Basis per Digest fest, liest ihre Paketliste
(`/lib/apk/db/installed`) für beide Plattformen und ruft `tools/package/basis-quellen.mjs` auf. Das holt pro
Quellpaket das Build-Rezept von Alpine zum dort vermerkten aports-Commit und alle Originalquellen aus dessen
SHA-512-Liste (jede Datei geprüft), legt Hinweis und Lizenztexte nach `/app/LIZENZEN/Basis-Abbild/` ins Abbild und
schreibt `lernpilot-<Version>-docker-quellen.tar` neben das Abbild (in `SHA256SUMS`). Das Archiv wird mit dem Abbild
im selben Release veröffentlicht (GPL-2.0 Abschnitt 3: gleichwertiger Zugang am selben Ort). Fehlt eine Datei, ein
Rezept, eine SHA-512-Liste oder der Wortlaut von GPL-2.0 oder LGPL-2.1, bricht der Bau ab; auch Dateien aus dem
Zwischenspeicher werden bei jedem Bau neu geprüft. Ein direkter `docker build` ohne `docker.mjs` bekommt nur einen
Platzhalter und ist nur für den Eigengebrauch; `tools/release/freigeben.mjs` verweigert ein Release mit Abbild, aber
ohne Quellcode-Archiv. Für beta.1 (gleiche Pakete) erzeugt dasselbe
Werkzeug die Ergänzung aus den veröffentlichten Abbild-Dateien, ohne sie zu ändern.

### MPL-2.0-Pakete (Nachtrag 18.12.2026, ab 0.7.0-beta.2, Windows und Docker)

BlockNote (`@blocknote/core`, `react`, `mantine`, `code-block`) steht unter MPL-2.0 und ist unverändert, aber gebündelt
und verkleinert in `dist/assets` enthalten, also in Setup und Abbild. MPL-2.0 Abschnitt 3.2 verlangt, den Empfängern
zu sagen, wie sie den Quellcode genau dieser Fassung bekommen; Abschnitt 3.3 erlaubt das Bündeln mit eigenem Code,
der eigene Code bleibt davon unberührt. Umsetzung:
- `dist/lizenzen.txt` (Windows `LIZENZEN\Software-Dritter.txt`, Docker `/app/dist/lizenzen.txt`) nennt je MPL-Paket
  den Quellcode beim Release-Tag (`https://github.com/<Repo>/tree/v<Version>/<Ordner>`), das genaue npm-Archiv aus
  `package-lock.json` und das Archiv `lernpilot-<Version>-mpl-quellen.tar`.
- `tools/package/build.mjs` schreibt dieses Archiv (`tools/package/mpl-quellen.mjs`). Darin der Quellcode aus dem
  Repository der Entwickler beim Tag der Version (`git archive` der Paketordner plus der Dateien im Hauptordner:
  Lizenz, Workspace, Build-Konfiguration); jeder Paketordner muss dort genau Name und Version tragen, sonst bricht der
  Bau ab. Dazu die npm-Archive, aus denen gebaut wurde, jedes nur mit der SHA-512 aus der Lockfile, der Wortlaut der
  MPL-2.0 und ein Hinweis mit Commit. Die npm-Archive allein reichen nicht: `@blocknote/core` enthält dort nur
  kompilierte Dateien und Schriften, keinen TypeScript-Quelltext. Das Archiv steht in `SHA256SUMS`;
  `freigeben.mjs` verweigert ein Release ohne es.
- Lizenz- und Hinweisdateien eines Pakets kommen alle in `lizenzen.txt`, auch `NOTICE`-Dateien: `@blocknote/core`
  bringt darin den MIT-Hinweis der mitgelieferten Emoji-Daten (emojibase) mit. Ein MIT-Paket ohne Lizenzdatei bekommt
  den MIT-Wortlaut mit dem Autor aus `package.json`.
- Im Docker-Abbild steht zusätzlich `ca-certificates-bundle` (MPL-2.0 AND MIT); dessen Quellcode liegt schon im
  Docker-Quellarchiv (Abschnitt oben).

Bis beta.1 fehlten die genaue Archivadresse, der NOTICE-Text von BlockNote und der MIT-Wortlaut für
`abstract-logging`. BlockNote war dort dieselbe Version 0.58.0; das beta.2-Archiv deckt sie mit ab, die
Ergänzung zu beta.1 nennt es.

## Verworfene Wege

- **Eigene Server-Codebasis oder eigener Build für Docker:** widerspricht der Vorgabe, verdoppelt Pflege und Tests.
- **Start als root und Wechsel des Benutzers per PUID/PGID-Skript (gosu, s6):** bequem für Bind-Mounts, aber das
  Image hätte root-Rechte beim Start. `user:` in Compose leistet dasselbe ohne sie.
- **Erstes Passwort über eine Umgebungsvariable:** Das Passwort stünde dauerhaft in der Compose-Datei und in
  `docker inspect`.
- **Ersteinrichtung in den ersten Minuten nach dem Start für jeden** (wie manche Admin-Oberflächen): Wer zuerst
  kommt, übernimmt den Server.
- **Datenbank auf NFS/SMB:** siehe oben.
- **distroless-Image:** kleiner, aber ohne Shell schwerer zu prüfen. Der Gewinn ist bei Alpine gering.

## Folgen

- Drei Startarten desselben Servers: Entwicklung/eigene Installation, Windows-App, Docker. Tests decken Konfiguration,
  Einrichtungscode und Sperre ab (`tests/server-mode.test.ts`). Die Container-Abläufe werden in einer echten
  Docker-Umgebung geprüft.
- Die Oberfläche bekommt nur ein Feld „Einrichtungscode“ im Einrichtungsformular und angepasste Hinweistexte.
