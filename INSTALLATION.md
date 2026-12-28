# Tagstep aus dem Quellcode betreiben (Windows)

Diese Anleitung richtet Tagstep auf einem Windows-PC dauerhaft aus dem Quellcode ein: mit Autostart, eigenem
Datenordner und auf Wunsch mit Zugriff von Laptop und Handy über Tailscale.

Für Windows ohne Git und Node.js gibt es das Setup ([INSTALLATION-WINDOWS.md](INSTALLATION-WINDOWS.md)), für einen
Server, ein NAS oder einen Raspberry Pi die Docker-Variante ([INSTALLATION-DOCKER.md](INSTALLATION-DOCKER.md)). Zum
Entwickeln und Ausprobieren genügt der Abschnitt „Entwickeln“ in der [README](README.md#entwickeln).

## Überblick

| Was | Wo |
| --- | --- |
| Programm | der geklonte Ordner, ein vollständiger Klon und kein Git-Worktree |
| Daten | `%LOCALAPPDATA%\LernPilot` mit `lernpilot.db`, `files\` (Bilder), `backups\`, `config.json` |
| Adresse am Server-PC | http://localhost:8430 (nur lokal gebunden, keine Freigabe in der Windows-Firewall nötig) |
| Adresse von anderen Geräten | `https://<pc-name>.<tailnet>.ts.net:8443` (nur im eigenen Tailnet, siehe Schritt 3) |

Voraussetzungen: Windows 10 oder 11, [Node.js 24](https://nodejs.org) oder neuer, Git.

## 1. Installieren (ohne Administratorrechte)

Im geklonten Ordner:

```powershell
.\install-lernpilot.cmd
```

Das Skript installiert die Abhängigkeiten, baut die Web-App, legt die Verknüpfung `LernPilot-Server` im Autostart-Ordner und `Tagstep` auf dem Desktop an und startet Tagstep minimiert. Die Verknüpfung öffnet ein eigenes Konsolenfenster (`conhost.exe`), nicht Windows
Terminal: Ein Update von Windows Terminal schließt dessen Fenster und hätte Tagstep dabei beendet.

Ohne Autostart: `.\install-lernpilot.cmd -NoAutostart`.

Das Skript markiert den Ordner als Installation (`.lernpilot-production`). Nur ein so markierter Ordner nutzt `%LOCALAPPDATA%\LernPilot` und Port 8430; jede andere Kopie braucht `LERNPILOT_HOME` und `LERNPILOT_PORT`. So öffnet ein Entwicklungsstand nie versehentlich die echten Daten.

## 2. Passwort festlegen

http://localhost:8430 öffnen, den Einrichtungscode eingeben und ein Passwort festlegen. Der Code steht im Fenster des Servers und in `%LOCALAPPDATA%\LernPilot\einrichtungscode.txt`. Er gilt bis zum nächsten Neustart. So kann kein anderes Konto auf dem PC die Einrichtung übernehmen. **Erst danach** Schritt 3 ausführen.

## 3. Laptop und Handy über Tailscale (optional)

[Tailscale](https://tailscale.com) verbindet die eigenen Geräte verschlüsselt miteinander, ohne Tagstep ins Internet zu stellen. Einmalig am Server-PC:

```powershell
& "C:\Program Files\Tailscale\tailscale.exe" serve --bg --https=8443 http://127.0.0.1:8430
```

Alternativ macht `.\install-lernpilot.cmd -Tailscale` das mit. Prüfen:

```powershell
& "C:\Program Files\Tailscale\tailscale.exe" serve status
```

Erwartet: `:8443 → 127.0.0.1:8430`. Andere Einträge bleiben unberührt.

Auf Laptop oder Handy (Tailscale-App verbunden) `https://<pc-name>.<tailnet>.ts.net:8443` öffnen und anmelden. Das Gerät bleibt 180 Tage angemeldet.

**iPhone:** in Safari „Teilen → Zum Home-Bildschirm“. Danach startet Tagstep wie eine App.

Zur Kontrolle auf dem Handy einen Satz schreiben, „Gespeichert“ abwarten und am Laptop neu laden: Der Satz ist da.

Rückgängig machen: `tailscale serve --https=8443 off`.

## 4. Zweites Sicherungsziel (Schutz gegen Festplattenausfall)

Tagstep sichert stündlich (nur wenn sich etwas geändert hat) nach `%LOCALAPPDATA%\LernPilot\backups`. Das liegt auf derselben Platte. Für den Plattenausfall ein zweites Ziel auf einem anderen Gerät eintragen.

Am Server-PC `http://localhost:8430` öffnen, **Einstellungen → Daten und Sicherung → Weitere Sicherungsziele**, Ordner eintragen (z. B. `E:\Tagstep-Sicherung` oder `\\NAS\Sicherung\Tagstep`), **Prüfen und eintragen**. Der Ordner muss schon existieren und **leer** sein (oder schon eine Tagstep-Sicherung enthalten), damit Tagstep nie fremde Dateien überschreibt oder beim Aufräumen alter Stände löscht. Er darf nicht innerhalb der Tagstep-Daten liegen, auch nicht über eine Verknüpfung. Tagstep prüft, ob es dort schreiben kann, und sichert sofort; ein Neustart ist nicht nötig. Über Tailscale oder vom Handy lassen sich Ziele nur ansehen, nicht ändern.

Die Datenbank selbst bleibt immer auf dem Server-PC. Ins Ziel wird nur die fertige, geprüfte Sicherung kopiert. Jede neu kopierte Datei und die Datenbank werden danach gelesen und per Prüfsumme verglichen; erst dann gilt die Sicherung im Ziel als vorhanden. **Jetzt sichern** prüft zusätzlich alle schon vorhandenen Bilder im Ziel und ersetzt beschädigte. Ein langsames oder nicht erreichbares NAS hält Tagstep nicht auf: die lokale Sicherung läuft trotzdem, nach 5 Minuten (bei „Jetzt sichern“ nach 60 Sekunden) steht „antwortet zu langsam“ in den Einstellungen, die Kopie läuft im Hintergrund weiter und trägt ihr Ergebnis selbst ein. Bricht die Verbindung mitten im Kopieren ab, bleibt im Ziel nur eine unfertige `.tmp`-Datei, die nie als Sicherung zählt; der nächste Lauf versucht es erneut.

Alternativ von Hand in `%LOCALAPPDATA%\LernPilot\config.json`, dann Neustart:

```json
{
  "backupTargets": ["\\\\NAS\\Sicherung\\Tagstep"]
}
```

oder einen USB-Datenträger (`"E:\\Tagstep-Sicherung"`). Danach Tagstep neu starten. Unter **Einstellungen → Daten und Sicherung** steht für jedes Ziel „OK“ oder der Fehler; „Jetzt sichern“ prüft es sofort. Ein nicht eingesteckter USB-Stick wird dort als Fehler angezeigt, die lokale Sicherung läuft weiter.

Aufbewahrung: alles der letzten 48 Stunden, danach einer pro Tag (30 Tage), einer pro Woche (26 Wochen), einer pro Monat dauerhaft. Bilder werden nur einmal kopiert.

Zusätzlich jederzeit möglich: **Einstellungen → Alles exportieren** lädt ein ZIP mit Markdown, Bildern und JSON herunter, etwa auf den Laptop.

Ohne zweites Ziel schützen die Sicherungen gegen versehentliches Löschen, Bedienfehler und beschädigte Datenbanken, **nicht gegen Ausfall oder Diebstahl der Festplatte**. Die Einstellungsseite zeigt dazu eine Warnung, bis ein zweites Ziel läuft.

## 5. Wiederherstellen

1. Tagstep beenden: im Konsolenfenster von Tagstep **Strg+C** drücken. Tagstep sichert, schließt die Datenbank
   und beendet sich; danach das Fenster schließen. (Nur das Fenster zu schließen beendet Tagstep sofort, ohne
   letzte Sicherung; die Daten bleiben trotzdem heil.)
2. ```powershell
   npm run restore -- "\\NAS\Sicherung\Tagstep"
   ```
   Ohne weitere Angabe wird der neueste Stand genommen; ein bestimmter: `npm run restore -- "<Ordner>" lernpilot-2026-12-14T18-00-00Z.sqlite`.
3. Tagstep starten.

Der vorherige Stand bleibt als `vor-wiederherstellung-<Zeit>.db` im Datenordner liegen. Fehlende Bilder werden aus der Sicherung zurückkopiert. Bei laufendem Tagstep verweigert das Skript die Arbeit.

Einzelne Tage lassen sich ohne Wiederherstellung über **Versionen** im Tag zurückholen.

### Anmeldung gesperrt

Nach zehn falschen Passwörtern nimmt Tagstep 15 Minuten lang keins mehr an. Geräte, die sich mit dem jetzigen Passwort schon einmal
angemeldet haben, betrifft das nur, wenn die Fehlversuche von ihnen selbst kamen. Mit dem Anmeldecode geht es sofort: Er steht so lange
in der Datei `anmeldecode.txt` im Datenordner, und die Anmeldeseite zeigt ein Feld dafür.

### Passwort vergessen

Am Server-PC im Programmordner `passwort-lernpilot.cmd` doppelklicken und zweimal das neue Passwort eingeben, die Eingabe bleibt
unsichtbar. Unter Linux und macOS im selben Ordner `npm run passwort`. Tagstep darf dabei laufen, muss aber nicht. Ausführen muss es der
Benutzer, dem die Daten gehören. Läuft Tagstep mit `LERNPILOT_HOME`, gilt dieselbe Angabe auch hier.

Einträge, Bilder, Versionen und Sicherungen bleiben unverändert, alle Geräte melden sich danach neu an. Eine Sicherung braucht es dafür
nicht. Als Notfalllösung bleibt der Weg von Hand: Datenordner umbenennen, neu einrichten, letzte Sicherung wiederherstellen (wie oben).

## 6. Aktualisieren

Vorher unter **Einstellungen → Daten und Sicherung** auf **Jetzt sichern** klicken. Dann im geklonten Ordner den neuen Stand holen und neu installieren:

```powershell
git pull --ff-only
.\install-lernpilot.cmd -NoAutostart
```

Die Datenbank wird beim Start automatisch auf das neue Schema gebracht; davor schreibt Tagstep eine Sicherung.

Rückweg: `git checkout <vorherige Version>` und erneut `.\install-lernpilot.cmd -NoAutostart`. Eine ältere Version öffnet keine Datenbank mit neuerem Schema. Dann die Sicherung von vor dem Update zurückspielen (Abschnitt 5).

### Neuer Name und neues App-Icon auf Geräten, die LernPilot schon installiert haben

Mit 0.7.0-beta.4 heißt LernPilot jetzt Tagstep. Adresse, Daten, Passwort, Autostart und Einstellungen bleiben gleich.

Daten auf dem Server sind davon nie betroffen. Gefährdet wären nur **noch nicht gesendete Entwürfe** auf genau diesem Gerät. Deshalb vor jedem Schritt, der eine installierte App entfernt: Tagstep auf dem Gerät **online** öffnen und warten, bis oben „Gespeichert“ steht. **Keine Browserdaten oder Website-Daten löschen**, auch nicht „Cache leeren“ für Tagstep: dort liegen die Entwürfe und die Offline-Kopie der App.

- **Browser-Tab (Laptop, PC):** einmal neu laden. Zeigt der Tab noch das alte Bild, Strg+F5 (lädt neu, löscht keine Daten).
- **Desktop-Verknüpfung am Server-PC:** `install.ps1` hat sie mit dem neuen Icon neu geschrieben. Zeigt Windows noch das alte Bild, liegt das am Icon-Zwischenspeicher von Windows: Rechtsklick auf den Desktop → *Aktualisieren*; hilft das nicht, `ie4uinit.exe -show` ausführen (ohne Administratorrechte) oder ab- und wieder anmelden.
- **Als App installiert in Edge oder Chrome (Laptop):** Der Browser übernimmt Name und Icon aus dem Manifest meist von selbst, manchmal nach einer kurzen Rückfrage beim nächsten Start der App, das kann bis zu einem Tag dauern. Danach nichts weiter tun. Erst wenn nach einigen Tagen noch der alte Name oder das alte Icon da ist: Tagstep online öffnen, „Gespeichert“ abwarten, unter `edge://apps` bzw. `chrome://apps` LernPilot entfernen, **ohne** das Kästchen „Daten löschen“ anzukreuzen, dann Tagstep erneut öffnen (Tailscale-Adresse) und über das Symbol in der Adressleiste wieder installieren.
- **iPhone (Home-Bildschirm):** iOS übernimmt einen neuen Namen und ein neues Icon nie von selbst. Tagstep vom Home-Bildschirm aus online öffnen und „Gespeichert“ abwarten. Dann das Symbol lange drücken → *App entfernen* → *Vom Home-Bildschirm entfernen*. In Safari die Tailscale-Adresse öffnen, anmelden, *Teilen* → *Zum Home-Bildschirm*. Hinweis: Auf dem iPhone hat die installierte App einen eigenen Speicher; ihre Offline-Kopie entsteht beim ersten Öffnen neu, deshalb einmal online öffnen, bevor man sie offline braucht.

## 7. Bekannte Einschränkungen

- Den gleichen Tag gleichzeitig in **zwei Tabs desselben Browsers** offline bearbeiten: der zuletzt gespeicherte Entwurf gewinnt. Ein Tab pro Gerät ist sicher; zwischen Geräten entstehen Konfliktkopien unter „Versionen“.
- Schreiben zwei Geräte gleichzeitig am selben Tag, wird nicht zusammengeführt: der zweite Stand liegt als Kopie unter „Versionen“ und muss bei Bedarf von Hand übernommen werden.
- Ein Bild, das auf der Platte des Server-PCs beschädigt wird, ohne seine Größe zu ändern, erkennt die lokale Sicherung nicht. Die Kopie in ein weiteres Ziel meldet es dagegen als Prüfsummenfehler.
- Die lokale Sicherung (ein Snapshot der Datenbank) hält den Server für die Dauer des Snapshots kurz an. Die Kopie auf ein weiteres Ziel läuft im Hintergrund. Beim Beenden wartet Tagstep höchstens 20 Sekunden auf sie; eine unfertige Kopie zählt nicht und wird beim nächsten Lauf wiederholt.
- Bei der stündlichen Sicherung gilt ein schon vorhandenes Bild im Ziel als vorhanden, wenn die Größe stimmt (neu kopierte werden immer per Prüfsumme verglichen). „Jetzt sichern“ prüft alle.
- Die Markierung „gleiche Festplatte“ vergleicht nur Laufwerksbuchstaben. Zwei Partitionen derselben Platte (C: und D:) erkennt sie nicht.
- Offline vor der ersten Nutzung kann „Formatieren“ nicht laden (die App sagt das); danach geht es auch offline.
- Ohne Verbindung startet Tagstep nur auf Geräten, die es vorher schon einmal online geöffnet haben.
- **Safari auf dem iPhone steht als Gerätetest noch aus.** Geprüft sind Darstellung und Bedienung in einem nachgebildeten iPhone, auch mit WebKit, der Technik hinter Safari. Das ersetzt kein echtes Gerät, vor allem nicht bei Bildschirmtastatur, Drehen und App vom Home-Bildschirm. Firefox und die installierte PWA sind nicht automatisiert geprüft.
- Nach einer Wiederherstellung über eine unlesbare Datenbank schützt nur die Uhrzeit vor erneut vergebenen Revisionen. Wurde die Uhr des PCs zusätzlich zurückgestellt, kann ein offenes Gerät ohne Konfliktkopie überschreiben.

## 8. Entfernen

Verknüpfung `LernPilot-Server` aus dem Autostart-Ordner (`shell:startup`) und `Tagstep.url` vom Desktop löschen, `tailscale serve --https=8443 off`. Die Daten in `%LOCALAPPDATA%\LernPilot` bleiben, bis du sie selbst löschst.
