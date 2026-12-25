# Tagstep für Windows installieren (Beta)

Tagstep ist ein Lerntagebuch: ein Eintrag pro Unterrichtstag, mit Bildern, Code-Beispielen, offenen Fragen und
einer Spielwiese für HTML, CSS und JavaScript. Deine Einträge bleiben auf deinem PC. Es gibt kein Konto, keine Cloud und keine
KI-Dienste. Nach neuen Versionen sucht Tagstep nur, wenn du es möchtest ([UPDATE-UND-SICHERUNG.md](UPDATE-UND-SICHERUNG.md)).

Solange die Beta geschlossen ist, sind die Pakete nur mit einem eingeladenen GitHub-Konto erreichbar.

## Voraussetzungen

- Windows 10 (ab Version 1809) oder Windows 11, 64 Bit.
- Microsoft Edge (ist auf jedem Windows vorhanden).
- Keine Adminrechte nötig. Node.js, Git oder andere Entwicklerwerkzeuge brauchst du nicht.

## Installieren

1. Auf der Seite **Releases** dieses Repositorys bei der neuesten Version unter *Assets*
   `Tagstep-Setup-0.7.0-beta.5.exe` herunterladen. Wer möchte, prüft die Datei: In PowerShell
   `Get-FileHash .\Tagstep-Setup-0.7.0-beta.5.exe` ausführen, der angezeigte Wert muss (klein geschrieben) in
   `SHA256SUMS` neben dem Dateinamen stehen.
2. Doppelklick auf das Setup.
3. **Windows warnt:** „Der Computer wurde durch Windows geschützt“. Das liegt daran, dass die Beta noch nicht
   digital signiert ist. Windows kennt den Herausgeber deshalb nicht. Hast du die Datei von der Release-Seite
   geladen und stimmt die Prüfsumme: **Weitere Informationen** → **Trotzdem ausführen**. Kommt die Datei aus einer
   anderen Quelle: nicht ausführen.

   **Intelligente App-Steuerung (Smart App Control):** Ist sie auf deinem PC eingeschaltet, bricht das Setup mit
   „Fehler 4551: Eine Anwendungssteuerungsrichtlinie hat diese Datei blockiert“ ab. Das ist eine bekannte
   Einschränkung der Beta: Windows lässt dort nur digital signierte Programme zu, und die Beta ist nicht signiert.
   Bitte schalte deswegen **keine** Schutzfunktion aus. Nimm stattdessen die Docker-Variante
   ([INSTALLATION-DOCKER.md](INSTALLATION-DOCKER.md)). Ob die Funktion bei dir an ist, siehst
   du unter *Windows-Sicherheit → App- & Browsersteuerung → Intelligente App-Steuerung* (nur ansehen, nichts ändern).
4. Das Setup fragt nur, ob es eine Desktop-Verknüpfung (empfohlen) und einen Autostart (optional) anlegen soll.
   Installiert wird in deinen Benutzerordner.
5. Am Ende „Tagstep jetzt starten“ angehakt lassen.

## Erster Start

Es öffnet sich ein eigenes Tagstep-Fenster. Lege ein Passwort fest (mindestens 8 Zeichen). Danach bist du
angemeldet und kannst den ersten Tag anlegen. Die Hilfe (Fragezeichen oben) erklärt die Bedienung.

Rechts unten im Infobereich der Taskleiste erscheint das Tagstep-Symbol (eventuell hinter dem Pfeil `^`).
Rechtsklick darauf:

- **Tagstep öffnen:** öffnet das Fenster wieder. Ein Doppelklick auf das Symbol tut dasselbe.
- **Sicherung wiederherstellen …:** siehe `UPDATE-UND-SICHERUNG.md`.
- **Datenordner öffnen:** zeigt, wo deine Daten liegen.
- **Beenden:** beendet Tagstep vollständig (vorher wird gesichert).

Das Fenster zu schließen beendet Tagstep nicht. Es läuft im Infobereich weiter, bis du **Beenden** wählst oder
dich abmeldest. Läuft Tagstep schon, öffnet ein zweiter Klick auf die Verknüpfung nur das Fenster.

## Wo liegt was?

| Ordner | Inhalt |
|---|---|
| `%LOCALAPPDATA%\Programs\LernPilot` | das Programm (wird bei Updates ersetzt) |
| `%LOCALAPPDATA%\LernPilotApp` | **deine Daten:** Einträge, Bilder, Sicherungen, Protokoll |

Die Datenbank muss auf diesem PC bleiben. Ein NAS oder eine USB-Platte eignen sich als zusätzliches
Sicherungsziel (*Einstellungen → Daten und Sicherung*).

## Deinstallieren

*Einstellungen → Apps → Installierte Apps → Tagstep → Deinstallieren.* Am Ende fragt Tagstep, ob auch deine
Daten gelöscht werden sollen. Vorgewählt ist **Nein**: Dann bleiben sie erhalten und werden bei einer neuen
Installation wieder verwendet.

## Wenn etwas nicht klappt

- Tagstep zeigt beim Start eine Meldung mit dem Grund und dem Pfad zum Protokoll
  (`%LOCALAPPDATA%\LernPilotApp\logs\server.log`). Melde es bitte wie in [FEEDBACK.md](FEEDBACK.md) beschrieben,
  mit der Meldung und dem Protokoll. Das Protokoll enthält keine Einträge, nur technische Meldungen.
- Das Fenster ist leer oder hängt: Tagstep über das Symbol **Beenden** und neu starten.
- Tagstep startet nach einem abgebrochenen Update nicht mehr:
  [Wenn ein Update abbricht](UPDATE-UND-SICHERUNG.md#wenn-ein-update-abbricht). Deine Einträge sind davon nicht betroffen.
