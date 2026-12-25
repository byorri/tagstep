# ADR 0010: Vollständige Sicherung und Wiederherstellung in der App

- Status: **angenommen** (18.12.2026, umgesetzt in 0.7.0-beta.2: Variante A, vierstufige Wiederherstellung)
- Ergänzt: ADR 0007 (Windows), ADR 0008 (Docker), ADR 0009 (Updates)

## Kontext

Bis 0.7.0-beta.1 gab es drei Dinge, die nach Sicherung aussehen:

1. **Automatische Sicherung** (stündlich): `backups/db/lernpilot-<zeit>.sqlite` plus `backups/files/`, optional kopiert auf weitere Ziele. Vollständig, aber nur als Ordner und nur außerhalb der App wiederherstellbar (Infobereich-Symbol unter Windows, `restore.ts` im Container).
2. **Sicherung vor Update**: nur die Datenbank (`…-vor-<version>.sqlite`). Die Bilder liegen weiter in `files/` desselben Datenordners.
3. **Export** (`/api/export.zip`): Markdown, Bilder und JSON zum Lesen. Nicht wiederherstellbar.

Lücken, die zur Beobachtung „nicht alle Bilder in der Sicherung“ passen:

- Bilder, die nur als Link auf eine Webseite gespeichert sind (eingefügtes HTML, „Einbetten“ per URL), liegen nie im Datenordner und fehlen in jeder Sicherung.
- Bilder, die ein Gerät offline eingefügt und noch nicht hochgeladen hat, stehen schon im Dokument, aber noch nicht auf dem Server.
- Wer nur `backups/db` kopiert oder eine Sicherung vor Update allein mitnimmt, hat keine Bilder.
- Es gibt keine einzelne Datei, die man von Windows nach Docker (oder zurück) mitnehmen kann.

Ein im Alltag gewachsener Datenbestand zeigte bei einer Zählung keinen dieser Fälle. Die Lücken sind also strukturell, nicht ein Fehler beim Kopieren.

## Entscheidung

1. **Ein Prüfmaßstab für alle Quellen.** Eine Sicherung ist vollständig, wenn ihre Datenbank die Integritätsprüfung besteht, ihr Schema nicht neuer ist als das Programm und jede Datei, auf die sie verweist (Tabelle `files` und jeder `/files/<sha256>.<ext>`-Verweis in Tagen und Versionen), mit passender Prüfsumme vorliegt. Bilder, die nur verlinkt sind, werden gezählt und als Warnung genannt.
2. **Sicherungsdatei zum Herunterladen** (`/api/backup.zip`): dieselbe Ordnerstruktur wie die automatische Sicherung (`db/`, `files/`, `LIESMICH.txt`) plus `manifest.json` (Format, Version, Schema, Zeitpunkt, Herkunft, Zählungen, SHA-256 der Datenbank). Ohne Anmeldungen, Passwort-Hash und Sicherungsstatus; gelöscht mit `secure_delete`, damit sie nicht in freien Seiten der Datei bleiben. Nicht verschlüsselt (siehe unten). Entpackt ist sie ein gewöhnlicher Sicherungsordner, also auch mit dem bisherigen Weg wiederherstellbar.
3. **Wiederherstellen in der App, im laufenden Server**, in vier Schritten (Quelle, Prüfung, Bestätigen, Ergebnis):
   - Quellen: lokale Stände (automatisch, vor Update, vor Wiederherstellung), Stände in eingetragenen weiteren Zielen, hochgeladene Sicherungsdatei.
   - Die Prüfung läuft auf einer Arbeitskopie, ältere Schemata werden dort migriert. Ohne bestandene Prüfung gibt es keinen Wiederherstellen-Knopf.
   - Bestätigen nur mit dem aktuellen Passwort.
   - Ablauf auf dem Server, unabhängig von der HTTP-Verbindung: erst eine geprüfte Sicherheitskopie (`backups/db/lernpilot-<zeit>-vor-wiederherstellung.sqlite`, wird nie ausgedünnt), dann fehlende Dateien mit Prüfsumme in `files/` (nur hinzufügen, nie löschen), dann **eine** SQLite-Transaktion: Inhaltstabellen ersetzen, Suchindex neu aufbauen, Revisionen anheben, Eintrag „letzte Wiederherstellung“ schreiben. Ein Abbruch vor dem Commit lässt alles unverändert; nach dem Commit ist alles da.
   - Passwort und Anmeldungen bleiben, ebenso Sicherungsziele und Sicherungsstatus. Übernommen werden Tage, Versionen, Dateiliste, gemeinsame Einstellungen und Wiederholungs-Bewertungen.
   - Andere Geräte: Die Revisionen werden über alles gehoben, was ein offenes Gerät noch kennen kann (wie seit 0.6). Ihr nächster Speichervorgang wird zur Konfliktkopie unter „Versionen“, nichts wird überschrieben.
4. **Rückgängig** ist eine Wiederherstellung aus der Sicherheitskopie, mit eigener Sicherheitskopie davor. Der Knopf steht in den Einstellungen, solange der Eintrag „letzte Wiederherstellung“ besteht, unabhängig vom Dialog und nach einem Neustart.
5. **Sichtbarer Zustand**: letzte erfolgreiche Sicherung mit Zeit, fehlgeschlagene Läufe, nicht erreichbare weitere Ziele und unvollständige Stände werden in den Einstellungen deutlich angezeigt. Ein Stand, dem Dateien fehlen, heißt in der Liste „unvollständig“ und lässt sich nur mit ausdrücklicher Bestätigung wiederherstellen.
6. Der bisherige Weg ohne laufenden Server (`scripts/restore.ts`, Infobereich-Symbol) bleibt. Er nimmt jetzt auch die Sicherungsdatei (`.zip`) und behält das aktuelle Passwort, wenn die alte Datenbank lesbar ist.

## Verschlüsselung

Machbar mit `node:crypto` (scrypt als Schlüsselableitung, AES-256-GCM, abschnittsweise wegen großer Dateien). Nicht umgesetzt in 0.7.0-beta.2:

- Ein vergessenes Sicherungspasswort macht die Sicherung wertlos. Für eine Lern-App ohne Wiederherstellungs-Kontakt ist das das größere Risiko.
- Die Datei enthält Notizen, aber keine Zugangsdaten. Wer sie schützen will, legt sie in einen verschlüsselten Ordner (BitLocker To Go, VeraCrypt, verschlüsselter Cloud-Ordner).
- Der Dialog sagt das deutlich: „nicht verschlüsselt“.

Kann später als zweite Formatversion dazukommen, ohne das Format zu brechen (`manifest.json` trägt `formatVersion`).

## Folgen

- Eine Wiederherstellung blockiert den Server für die Dauer der Transaktion. Bei den erwarteten Datenmengen (bis einige hundert Tage) sind das Sekunden.
- Sicherheitskopien vor Wiederherstellung sammeln sich in `backups/db` (sie werden nie ausgedünnt). Sie sind klein und selten.
- Geräte-Einstellungen (Darstellung, Zoom) liegen im Browser und gehören nicht zur Sicherung. Die Server-Konfiguration (`config.json`: Port, Sicherungsziele) auch nicht, weil sie zur Installation gehört.
