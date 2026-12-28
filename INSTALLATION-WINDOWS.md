# Tagstep für Windows installieren (Beta)

Tagstep ist ein Lerntagebuch: ein Eintrag pro Unterrichtstag, mit Bildern, Code-Beispielen, offenen Fragen und
einer Spielwiese für HTML, CSS und JavaScript. Deine Einträge bleiben auf deinem PC. Es gibt kein Konto, keine Cloud und keine
KI-Dienste. Nach neuen Versionen sucht Tagstep nur, wenn du es möchtest ([UPDATE-UND-SICHERUNG.md](UPDATE-UND-SICHERUNG.md)).

Tagstep ist eine Beta. Lies vor der Installation bitte die [bekannten Einschränkungen](EINSCHRAENKUNGEN.md) und richte ein
[zweites Sicherungsziel](UPDATE-UND-SICHERUNG.md#sicherungen) ein, wenn du damit im Alltag arbeitest.

## Voraussetzungen

- Windows 10 (ab Version 1809) oder Windows 11, 64 Bit.
- Microsoft Edge (ist auf jedem Windows vorhanden).
- Keine Adminrechte nötig. Node.js, Git oder andere Entwicklerwerkzeuge brauchst du nicht.

## Installieren

1. Auf der Seite [Releases](https://github.com/byorri/tagstep/releases) bei der neuesten Version unter *Assets*
   `Tagstep-Setup-0.7.0-beta.10.exe` und `SHA256SUMS` herunterladen, beide in denselben Ordner.
2. Doppelklick auf das Setup.
3. **Windows warnt:** „Der Computer wurde durch Windows geschützt“. Dem Setup fehlt noch eine Windows-Codesignatur,
   Windows kennt den Herausgeber deshalb nicht. Prüfe erst die Datei, bevor du die Warnung
   übergehst (**Nicht ausführen** schließt sie):

   - Im Explorer den Ordner mit beiden Dateien öffnen, oben in die Adresszeile `powershell` tippen und Enter drücken.
   - Diese Zeile einfügen und Enter drücken:

     ```powershell
     (Select-String (Get-FileHash .\Tagstep-Setup-0.7.0-beta.10.exe).Hash .\SHA256SUMS).Line
     ```

   - **Erscheint eine Zeile, die mit dem Namen des Setups endet,** hast du genau die Datei von der Release-Seite. Starte das Setup
     noch einmal und wähle **Weitere Informationen** → **Trotzdem ausführen**.
   - **Erscheint nichts,** ist die Datei unvollständig oder verändert. Führe sie nicht aus, lösche sie und lade sie neu. Bleibt es
     dabei, melde es bitte wie in [FEEDBACK.md](FEEDBACK.md) beschrieben.

   Die Prüfsumme zeigt, dass beim Laden nichts verändert wurde. Eine digitale Signatur ersetzt sie nicht. Kommt das Setup aus einer
   anderen Quelle als der Release-Seite, führe es nicht aus.

   **Intelligente App-Steuerung (Smart App Control):** Ist sie auf deinem PC eingeschaltet, bricht das Setup mit
   „Fehler 4551: Eine Anwendungssteuerungsrichtlinie hat diese Datei blockiert“ ab. Das ist eine bekannte
   Einschränkung der Beta: Windows lässt dort nur bekannte oder mit Codesignatur versehene Programme zu.
   Bitte schalte deswegen **keine** Schutzfunktion aus. Einen geprüften anderen Weg gibt es noch nicht, die Anleitung für
   [Docker Desktop](INSTALLATION-DOCKER.md#windows-pc-mit-docker-desktop) ist auf echten PCs noch ungeprüft. Ob die Funktion bei dir an ist, siehst
   du unter *Windows-Sicherheit → App- & Browsersteuerung → Intelligente App-Steuerung* (nur ansehen, nichts ändern).
4. Das Setup fragt nur, ob es eine Desktop-Verknüpfung (empfohlen) und einen Autostart (optional) anlegen soll.
   Installiert wird in deinen Benutzerordner. Den Autostart kannst du später jederzeit ändern ([Autostart](#autostart)).
5. Am Ende „Tagstep jetzt starten“ angehakt lassen.

## Erster Start

Es öffnet sich ein eigenes Tagstep-Fenster. Lege ein Passwort fest (mindestens 8 Zeichen). Danach bist du
angemeldet und kannst den ersten Tag anlegen. Die Hilfe (Fragezeichen oben) erklärt die Bedienung.

Rechts unten im Infobereich der Taskleiste erscheint das Tagstep-Symbol (eventuell hinter dem Pfeil `^`).
Rechtsklick darauf:

- **Tagstep öffnen:** öffnet das Fenster wieder. Ein Doppelklick auf das Symbol tut dasselbe.
- **Sicherung wiederherstellen …:** siehe `UPDATE-UND-SICHERUNG.md`.
- **Passwort zurücksetzen …:** legt ein neues Passwort fest, wenn du das alte vergessen hast.
- **Datenordner öffnen:** zeigt, wo deine Daten liegen.
- **Beenden:** beendet Tagstep vollständig (vorher wird gesichert).

Das Fenster zu schließen beendet Tagstep nicht. Es läuft im Infobereich weiter, bis du **Beenden** wählst oder
dich abmeldest. Läuft Tagstep schon, öffnet ein zweiter Klick auf die Verknüpfung nur das Fenster.

Links zu anderen Webseiten öffnen sich in dem Browser, den du in Windows als Standard festgelegt hast. Blinkt er nur in der
Taskleiste, ist die Seite schon offen und liegt hinter dem Tagstep-Fenster.

## Autostart

Unter *Einstellungen → Windows-App* legst du fest, ob Tagstep beim Anmelden an Windows im Hintergrund startet. Es öffnet sich dabei kein
Fenster, nur das Symbol im Infobereich erscheint. Ändern lässt es sich nur an dem PC, auf dem Tagstep läuft.

Steht dort **In Windows ausgeschaltet**, wurde Tagstep in Windows selbst abgestellt. Einschalten geht dann nur dort:
*Windows-Einstellungen → Apps → Autostart*.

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
  mit der Meldung im Wortlaut. Das Protokoll bitte nicht anhängen: Es enthält keine Einträge, aber vielleicht Ordnerpfade und
  Rechnernamen.
- Passwort vergessen: Auf der Anmeldeseite **Passwort vergessen?** wählen oder Rechtsklick auf das Tagstep-Symbol im
  Infobereich → **Passwort zurücksetzen …**. Mehr dazu unter [Passwort vergessen](UPDATE-UND-SICHERUNG.md#passwort-vergessen).
- „Zu viele Fehlversuche“ bei der Anmeldung: 15 Minuten warten, oder am PC Tagstep über das Startmenü neu öffnen. Dieses Fenster nimmt
  das Passwort sofort an. Für ein anderes Gerät steht der Anmeldecode so lange in `%LOCALAPPDATA%\LernPilotApp\anmeldecode.txt`. Kommen
  die Versuche nicht von dir, hat ein anderes Konto an diesem PC oder ein Gerät in deinem Netz geraten.
- „Der Server hat sich nach 90 Sekunden nicht gemeldet“ nach einem Update:
  [das liegt an einer sehr großen Datenbank](UPDATE-UND-SICHERUNG.md#wenn-der-erste-start-zu-lange-dauert).
- Das Fenster ist leer oder hängt: Tagstep über das Symbol **Beenden** und neu starten.
- Tagstep startet nach einem abgebrochenen Update nicht mehr:
  [Wenn ein Update abbricht](UPDATE-UND-SICHERUNG.md#wenn-ein-update-abbricht). Deine Einträge sind davon nicht betroffen.
