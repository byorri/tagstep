#!/bin/sh
# Container test of the self-hosted version (ADR 0008), with the real docker-compose.yml:
#   sh docker/test-docker.sh <work folder> <old image> <new image> [port] [arm64 image, default: old image]
# First setup with the code, data, restart, recreate, update and way back, restore, second container on the same
# volume, rights, host check, extra backup target, ARM64. Uses its own compose project, volume and port.
set -u
WORK=$1 OLD=$2 NEW=$3 PORT=${4:-8467} ARM=${5:-$2}
OLDV=${OLD##*:} NEWV=${NEW##*:} # versions from the image tags, e.g. lernpilot:0.7.0-beta.3
HERE=$(cd "$(dirname "$0")" && pwd)
P=lernpilot-test
URL="http://localhost:$PORT"
JAR="$WORK/cookies.txt"
RES="$WORK/ergebnis.txt"
FAILS=0
mkdir -p "$WORK/sicherung"
cp "$HERE/docker-compose.yml" "$WORK/docker-compose.yml"
: >"$RES"
log() { echo "$(date +%H:%M:%S) $*" | tee -a "$RES"; }
check() { # check "<name>" <command...>
  name=$1
  shift
  if "$@" >/dev/null 2>&1; then log "OK      $name"; else FAILS=$((FAILS + 1)); log "FEHLER  $name"; fi
}
env_for() { # image, extra lines
  printf 'LERNPILOT_IMAGE=%s\nLERNPILOT_PUBLISH_PORT=%s\nLERNPILOT_ALLOWED_HOSTS=%s\nLERNPILOT_BACKUP_TARGETS=%s\n' "$1" "$PORT" "${2:-}" "${3:-}" >"$WORK/.env"
}
dc() { docker compose -p "$P" --project-directory "$WORK" -f "$WORK/docker-compose.yml" "$@"; }
health() { docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q lernpilot)" 2>/dev/null; }
wait_healthy() {
  i=0
  while [ $i -lt 90 ]; do
    [ "$(health)" = healthy ] && return 0
    i=$((i + 1))
    sleep 1
  done
  return 1
}
api() { # method path [json]
  if [ $# -ge 3 ]; then
    curl -s -b "$JAR" -c "$JAR" -X "$1" -H "Origin: $URL" -H 'Content-Type: application/json' -d "$3" "$URL$2"
  else
    curl -s -b "$JAR" -c "$JAR" -X "$1" -H "Origin: $URL" "$URL$2"
  fi
}
status_of() { curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -X "$1" -H "Origin: $URL" -H 'Content-Type: application/json' -d "${3:-{\}}" "$URL$2"; }
day_text() { api GET /api/days/2026-12-15 | sed -n 's/.*"text":"\([^"]*\)".*/\1/p'; }
save_day() {
  rev=$(api GET /api/days/2026-12-15 | sed -n 's/.*"revision":\([0-9]*\).*/\1/p')
  api PUT /api/days/2026-12-15 "{\"format\":4,\"baseRevision\":${rev:-0},\"doc\":[{\"id\":\"b1\",\"type\":\"paragraph\",\"props\":{},\"content\":[{\"type\":\"text\",\"text\":\"$1\",\"styles\":{}}],\"children\":[]}],\"meta\":{}}" >/dev/null
}
login() { rm -f "$JAR" && api POST /api/login "{\"password\":\"${1:-beta-test-123}\"}" | grep -q '"ok":true'; }
type_password() { # password, command: types it twice at a terminal, as a user does after docker exec -it
  (sleep 4; printf '%s\r' "$1"; sleep 2; printf '%s\r' "$1"; sleep 4) | script -qec "$2" /dev/null >"$WORK/passwort.txt" 2>&1
  grep -q 'Passwort geändert' "$WORK/passwort.txt" && ! grep -q "$1" "$WORK/passwort.txt"
}
is() { [ "$1" = "$2" ]; }
has() { echo "$1" | grep -q -- "$2"; }

log "Docker $(docker version -f '{{.Server.Version}}'), Compose $(docker compose version --short), $(uname -m)"
dc down -v >/dev/null 2>&1

# 1 first start
env_for "$OLD"
check "Start mit docker compose up -d ($OLD)" dc up -d
check 'Healthcheck meldet healthy' wait_healthy
CID=$(dc ps -q lernpilot)
CODE=$(dc logs lernpilot 2>&1 | sed -n 's/.*Einrichtungscode für die erste Anmeldung: \([A-Z0-9-]*\).*/\1/p' | tail -1)
check "Einrichtungscode im Protokoll ($CODE)" has "$CODE" '^[A-Z0-9]\{4\}-[A-Z0-9]\{4\}-[A-Z0-9]\{4\}$'
S=$(api GET /api/session)
check 'Ersteinrichtung nur mit Code (setupWithCode true)' has "$S" '"setupWithCode":true'
check 'Einrichtung ohne Code abgelehnt (403)' is "$(status_of POST /api/setup '{"password":"beta-test-123"}')" 403
check 'Einrichtung mit falschem Code abgelehnt (403)' is "$(status_of POST /api/setup '{"password":"beta-test-123","code":"AAAA-AAAA-AAAA"}')" 403
check 'Einrichtung mit Code' has "$(api POST /api/setup "{\"password\":\"beta-test-123\",\"code\":\"$CODE\"}")" '"ok":true'
check 'Code-Datei danach gelöscht' sh -c "! docker exec $CID test -e /data/einrichtungscode.txt"
save_day 'Docker-Testeintrag'
check 'Eintrag speichern und lesen' is "$(day_text)" 'Docker-Testeintrag'
check 'Sicherung jetzt' has "$(api POST /api/backups/run '{}')" '"ok":true'
check 'Zeitzone im Container (TZ)' has "$(docker exec "$CID" node -e 'console.log(new Date().toString())')" 'Mitteleurop\|GMT+0[12]00'

# 2 rights and protection
check 'Läuft als uid 1000, nicht root' is "$(docker exec "$CID" id -u)" 1000
check 'Dateisystem schreibgeschützt außer /data' sh -c "! docker exec $CID sh -c 'echo x > /app/x' && docker exec $CID sh -c 'echo x > /data/.probe && rm /data/.probe'"
check 'Keine Linux-Sonderrechte (CapEff 0)' is "$(docker exec "$CID" sh -c 'grep CapEff /proc/self/status' | awk '{print $2}')" 0000000000000000
check 'Port nur an 127.0.0.1 des Hosts' is "$(docker port "$CID" 8080/tcp)" "127.0.0.1:$PORT"
check 'Fremder Hostname abgelehnt (421)' is "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' "$URL/")" 421
check 'Abgelehnter Name steht im Protokoll' sh -c "docker logs $CID 2>&1 | grep -q 'unbekannten Hostnamen \"evil.example\"'"
check 'Schreiben von fremder Seite abgelehnt (403)' is "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -X PUT -H 'Origin: http://evil.example' -H 'Content-Type: application/json' -d '{}' "$URL/api/days/2026-12-15")" 403
check 'Ohne Anmeldung keine Daten (401)' is "$(curl -s -o /dev/null -w '%{http_code}' "$URL/api/days/2026-12-15")" 401
check 'Seite mit CSP (default-src self, frame-ancestors none)' sh -c "curl -sI $URL/ | grep -i content-security-policy | grep -q \"frame-ancestors 'none'\""
check 'Spielwiese: eigene CSP mit Trusted Types' sh -c "curl -sI $URL/sandbox.html | grep -i content-security-policy | grep -q \"require-trusted-types-for 'script'\""
check 'Hinter HTTPS-Proxy (X-Forwarded-Proto): Cookie mit Secure' sh -c "curl -s -o /dev/null -D - -X POST -H 'Origin: $URL' -H 'X-Forwarded-Proto: https' -H 'Content-Type: application/json' -d '{\"password\":\"beta-test-123\"}' $URL/api/login | grep -i '^set-cookie: lp_session=' | grep -qi secure"
check 'Ohne Proxy: Cookie ohne Secure (sonst ginge HTTP im Heimnetz nicht)' sh -c "curl -s -o /dev/null -D - -X POST -H 'Origin: $URL' -H 'Content-Type: application/json' -d '{\"password\":\"beta-test-123\"}' $URL/api/login | grep -i '^set-cookie: lp_session=' | grep -vqi secure"
check 'Sicherungsziele lassen sich in der App nicht ändern (403)' is "$(status_of POST /api/backups/targets '{"path":"/tmp"}')" 403

# 3 restart and recreate
check 'Neustart (docker compose restart)' dc restart
wait_healthy
check 'Nach Neustart: Anmeldung mit dem Passwort' login
check 'Nach Neustart: Eintrag da' is "$(day_text)" 'Docker-Testeintrag'
check 'Neustart: kein neuer Einrichtungscode' sh -c "! docker logs $(dc ps -q lernpilot) 2>&1 | tail -3 | grep -q Einrichtungscode"
check 'Container entfernen und neu erstellen (down, up)' sh -c "docker compose -p $P --project-directory $WORK down && docker compose -p $P --project-directory $WORK up -d"
wait_healthy
login
check 'Nach Neuerstellung: Daten aus dem Volume' is "$(day_text)" 'Docker-Testeintrag'

# 4 second container on the same volume, restore while running
VOL="${P}_lernpilot-data"
OUT=$(docker run --rm -v "$VOL:/data" "$OLD" 2>&1)
check 'Zweiter Container auf demselben Volume startet nicht' has "$OUT" 'läuft schon mit diesem Datenordner'
OUT=$(dc run --rm --no-deps lernpilot node scripts/restore.ts /data/backups 2>&1)
check 'Wiederherstellen bei laufendem Server abgelehnt' has "$OUT" 'läuft noch'

# 5 update and the way back
env_for "$NEW"
check "Update: neues Image ($NEW), docker compose up -d" dc up -d
wait_healthy
check 'Nach Update: Anmeldung mit altem Passwort' login
check "Nach Update: neue Version $NEWV" has "$(curl -s $URL/api/health)" "\"version\":\"$NEWV\""
check 'Nach Update: Eintrag da' is "$(day_text)" 'Docker-Testeintrag'
SNAP=$(docker exec "$(dc ps -q lernpilot)" ls /data/backups/db | grep -- "-vor-$NEWV.sqlite" | head -1)
check "Sicherung vor dem Update ($SNAP)" has "$SNAP" "vor-$NEWV"
case $NEWV in 0.7.0-beta.[12]) ;; *) # the update section exists from beta.3 on (ADR 0011): it only informs
  U=$(api GET /api/updates)
  check 'Updates: Docker zeigt nur einen Hinweis (canInstall false)' has "$U" '"deployment":"docker","installed":'
  check 'Updates: kein Installieren im Container' has "$U" '"canInstall":false'
  check 'Updates: Download und Installieren abgelehnt' sh -c "[ \"$(status_of POST /api/updates/download)\" != 200 ] && [ \"$(status_of POST /api/updates/install '{"target":"neu"}')\" != 200 ]"
  C=$(dc ps -q lernpilot)
  docker exec "$C" node -e "import('/app/server/githubLogin.ts').then((m) => m.writeGrant('/data', { accessToken: 'ghu_erfunden', connectedAt: 'heute' }))"
  check 'GitHub-Zugang: Datei nur für den Benutzer des Containers (600, 1000)' is "$(docker exec "$C" stat -c '%a %u' /data/updates/github-anmeldung.json)" '600 1000'
  api POST /api/updates/disconnect '{}' > /dev/null
  check 'GitHub-Zugang: nach dem Trennen ist die Datei weg' sh -c "! docker exec $C test -e /data/updates/github-anmeldung.json"
  check 'Kein Docker-Socket im Container' sh -c "! docker inspect -f '{{range .Mounts}}{{.Source}} {{end}}' $(dc ps -q lernpilot) | grep -q docker.sock && ! docker exec $(dc ps -q lernpilot) test -e /var/run/docker.sock"
  ;;
esac
if docker exec "$(dc ps -q lernpilot)" test -e scripts/passwort.ts; then # forgotten password (ADR 0018)
  C=$(dc ps -q lernpilot)
  COMPOSE="docker compose -p $P --project-directory $WORK -f $WORK/docker-compose.yml"
  check 'Neues Passwort: docker exec -it im laufenden Container, Eingabe unsichtbar' type_password docker-neu-456 "docker exec -it $C node scripts/passwort.ts"
  check 'Neues Passwort: bisherige Sitzung ungültig (401)' is "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$URL/api/status")" 401
  check 'Neues Passwort: gilt ohne Neustart, das alte nicht mehr' sh -c "curl -s -X POST -H 'Origin: $URL' -H 'Content-Type: application/json' -d '{\"password\":\"beta-test-123\"}' $URL/api/login | grep -q falsch"
  check 'Neues Passwort: Anmeldung' login docker-neu-456
  check 'Neues Passwort: Eintrag da' is "$(day_text)" 'Docker-Testeintrag'
  OUT=$(echo docker-root-789 | docker exec -i -u 0 "$C" node scripts/passwort.ts --stdin 2>&1)
  check 'Neues Passwort: als root abgelehnt' has "$OUT" 'Bitte als Benutzer 1000 ausführen'
  OUT=$(docker exec -i "$C" node scripts/passwort.ts docker-neu-789 2>&1)
  check 'Neues Passwort: nicht als Angabe im Aufruf' has "$OUT" 'gehört nicht in den Aufruf'
  dc stop >/dev/null 2>&1
  check 'Gestoppter Container: docker exec geht nicht' sh -c "! docker exec $C true"
  check 'Gestoppter Container: docker compose run' type_password docker-neu-789 "$COMPOSE run --rm --no-deps lernpilot node scripts/passwort.ts"
  dc start >/dev/null 2>&1
  wait_healthy
  check 'Gestoppter Container: gilt nach dem Start' login docker-neu-789
  dc stop >/dev/null 2>&1
  check 'Gestoppter Container ohne Compose: docker run --volumes-from' type_password beta-test-123 "docker run --rm -it --volumes-from $C $NEW node scripts/passwort.ts"
  dc start >/dev/null 2>&1
  wait_healthy
  check 'Gestoppter Container ohne Compose: gilt nach dem Start' login
  check 'Gestoppter Container: Eintrag da' is "$(day_text)" 'Docker-Testeintrag'
fi
if docker exec "$(dc ps -q lernpilot)" test -e server/passwordGuard.ts; then # guessing the password (ADR 0022)
  C=$(dc ps -q lernpilot)
  post_login() { # curl options for another device, then the body: prints the status
    body=$1
    shift
    curl -s -o /dev/null -w '%{http_code}\n' "$@" -X POST -H "Origin: $URL" -H 'Content-Type: application/json' -d "$body" "$URL/api/login"
  }
  RIGHT='{"password":"beta-test-123"}'
  login
  G=$(i=2; while [ $i -le 41 ]; do post_login "{\"password\":\"geraten-$i\"}" -4 --interface "127.0.0.$i"; i=$((i + 1)); done | sort | uniq -c | awk '{printf "%s x %s ", $2, $1}')
  check "Passwort raten mit wechselnden Adressen: $G" is "$G" '401 x 10 429 x 30 '
  api POST /api/logout '{}' >/dev/null
  check 'Passwort raten: bekanntes Gerät meldet sich trotzdem an' is "$(post_login "$RIGHT" -b "$JAR")" 200
  check 'Passwort raten: ein neues Gerät wartet' is "$(post_login "$RIGHT")" 429
  CODE=$(docker exec "$C" cat /data/anmeldecode.txt | sed -n 's/^Anmeldecode: \([A-Z0-9-]*\).*/\1/p')
  check 'Passwort raten: mit dem Anmeldecode aus dem Container geht es sofort' is "$(post_login "{\"password\":\"beta-test-123\",\"code\":\"$CODE\"}")" 200
  check 'Passwort raten: Anmeldecode nur für den Benutzer des Containers lesbar (600, 1000)' is "$(docker exec "$C" stat -c '%a %u' /data/anmeldecode.txt)" '600 1000'
  check 'Passwort raten: Anmeldecode steht nicht im Protokoll' sh -c "! docker logs $C 2>&1 | grep -q -- '$CODE'"
fi
env_for "$OLD"
check "Rückweg auf $OLD" dc up -d
wait_healthy
login
check 'Rückweg: alte Version läuft mit denselben Daten' sh -c "curl -s $URL/api/health | grep -q '\"version\":\"$OLDV\"'"
check 'Rückweg: Eintrag da' is "$(day_text)" 'Docker-Testeintrag'

# 6 restore
save_day 'Versehentlich überschrieben'
dc stop >/dev/null 2>&1
OUT=$(dc run --rm --no-deps lernpilot node scripts/restore.ts /data/backups "$SNAP" 2>&1)
echo "$OUT" >"$WORK/wiederherstellen.txt"
check 'Wiederherstellen mit docker compose run' has "$OUT" 'iederhergestellt'
dc start >/dev/null 2>&1
wait_healthy
login
check 'Nach Wiederherstellen: Stand vor dem Update' is "$(day_text)" 'Docker-Testeintrag'

# 7 extra backup target and allowed host name
env_for "$OLD" 'lernpilot.test' '/sicherung'
sed -i 's|      - lernpilot-data:/data|      - lernpilot-data:/data\n      - '"$WORK"'/sicherung:/sicherung|' "$WORK/docker-compose.yml"
chmod 777 "$WORK/sicherung"
dc up -d >/dev/null 2>&1
wait_healthy
login
check 'Zusätzliches Sicherungsziel (LERNPILOT_BACKUP_TARGETS)' sh -c "curl -s -b $JAR -X POST -H 'Origin: $URL' -H 'Content-Type: application/json' -d '{}' $URL/api/backups/run >/dev/null; ls $WORK/sicherung/db | grep -q 'lernpilot-.*sqlite'"
check 'Ziel wird angezeigt, ist nicht änderbar' has "$(api GET /api/status)" '"targetsFromEnv":true'
check 'Erlaubter Hostname (LERNPILOT_ALLOWED_HOSTS)' is "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: lernpilot.test' "$URL/api/health")" 200

# 8 wrong rights, resources, stop
mkdir -p "$WORK/fremd" && chmod 755 "$WORK/fremd"
OUT=$(docker run --rm --user 4321 -v "$WORK/fremd:/data" "$OLD" 2>&1)
echo "$OUT" >"$WORK/rechte-meldung.txt"
check 'Ordner ohne Schreibrecht (uid 4321): klare Meldung' has "$OUT" 'darf dieses Programm nicht schreiben'
MEM=$(docker stats --no-stream --format '{{.MemUsage}}' "$(dc ps -q lernpilot)")
log "Speicher im Leerlauf: $MEM"
T0=$(date +%s)
dc stop >/dev/null 2>&1
T1=$(date +%s)
check "Geordnetes Beenden ($((T1 - T0)) s, Exit 0)" is "$(docker inspect -f '{{.State.ExitCode}}' "$(dc ps -aq lernpilot)")" 0

# 9 ARM64 (emulated with QEMU)
ARCH=$(docker run --rm --platform linux/arm64 "$ARM" node -e 'console.log(process.arch)' 2>&1)
check "ARM64-Image startet Node ($ARCH)" is "$ARCH" arm64
docker run -d --rm --name lernpilot-arm64 --platform linux/arm64 -p "127.0.0.1:$((PORT + 1)):8080" "$ARM" >/dev/null
i=0
while [ $i -lt 120 ] && ! curl -s "http://localhost:$((PORT + 1))/api/health" | grep -q '"ok":true'; do i=$((i + 1)); sleep 1; done
check 'ARM64: Server antwortet (Emulation)' sh -c "curl -s http://localhost:$((PORT + 1))/api/health | grep -q '\"ok\":true'"
docker stop lernpilot-arm64 >/dev/null 2>&1

dc down -v >/dev/null 2>&1
log "FERTIG, Fehler: $FAILS"
