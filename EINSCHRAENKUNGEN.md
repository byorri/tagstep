# Bekannte Einschränkungen der Beta

## Windows-Setup ist nicht digital signiert

Dem Setup fehlt eine Windows-Codesignatur, wie Windows sie von bekannten Herausgebern erwartet. Ein solches Zertifikat kostet meist
jedes Jahr Geld. Das hat zwei Folgen:

- **SmartScreen** zeigt beim ersten Start „Der Computer wurde durch Windows geschützt“. Hast du die Datei hier aus
  den Releases geladen und stimmt ihre [Prüfsumme](INSTALLATION-WINDOWS.md#installieren): *Weitere Informationen →
  Trotzdem ausführen*. Das ist eine Warnung, du schaltest dabei nichts ab.
- **Intelligente App-Steuerung (Smart App Control):** Ist sie eingeschaltet, blockiert Windows das Setup mit
  „Fehler 4551: Eine Anwendungssteuerungsrichtlinie hat diese Datei blockiert“. Das ist auf einem echten PC bestätigt und
  lässt sich nur mit einer Signatur beheben. Sie hat hohe Priorität, einen Termin gibt es noch nicht. Bitte schalte die
  Funktion **nicht** ab, nur um Tagstep zu installieren: Sie schützt den ganzen PC vor unbekannten Programmen. Einen
  geprüften anderen Weg gibt es für diese PCs noch nicht. Die Anleitung für
  [Docker Desktop](INSTALLATION-DOCKER.md#windows-pc-mit-docker-desktop) ist noch nicht auf einem echten Windows-PC durchgespielt.

Für Updates aus der App gilt dasselbe. Tagstep prüft dort zusätzlich seine eigene Herausgeber-Signatur, die
Windows aber nicht kennt. Blockiert Windows das Setup, bleibt die bisherige Version installiert und Tagstep meldet
das.

Tagstep verändert keine Sicherheitseinstellungen von Windows und umgeht keine Schutzfunktion.

## Weitere Einschränkungen

- **Docker Desktop auf Windows** ist beschrieben, aber noch nicht auf einem echten PC durchgespielt (getestet ist
  das Docker-Image selbst, unter Linux). Rückmeldungen dazu sind besonders willkommen.
- **Browser:** Geprüft sind Microsoft Edge und Google Chrome. Firefox ist noch nicht geprüft.
- **Docker aktualisierst du selbst.** Tagstep zeigt die Befehle, greift aber nicht auf Docker zu.
- **Zurück mit einem Klick** geht nur, wenn das Setup der vorigen Version in Tagstep vorliegt (beim Laden aus der App
  wird es mitgeladen) und sich das Datenformat nicht geändert hat. Von beta.3 bis beta.8 ist es gleich.
- **Abgebrochenes Update:** Geht der PC genau während der Installation aus, startet Tagstep eventuell erst wieder,
  wenn du das Setup noch einmal ausführst. Deine Einträge sind davon nicht betroffen, siehe
  [UPDATE-UND-SICHERUNG.md](UPDATE-UND-SICHERUNG.md#wenn-ein-update-abbricht).
- **Sehr große Datenbank:** Beim ersten Start nach einem Update kopiert und prüft Tagstep zuerst die ganze Datenbank. Mit rund
  280 MB dauert das 20 bis 25 Sekunden, mit 1 GB etwa eine Minute, auf einem langsamen PC länger. Die Windows-App wartet höchstens
  90 Sekunden, dann bricht sie den Start ab. Deine Einträge bleiben dabei unverändert,
  [so geht es weiter](UPDATE-UND-SICHERUNG.md#wenn-der-erste-start-zu-lange-dauert). Während der stündlichen Sicherung antwortet
  Tagstep bei dieser Größe außerdem einige Sekunden nicht. Es zählen Texte und gespeicherte Versionen, Bilder nicht. Zum Vergleich:
  1000 sehr volle Tage mit je drei gespeicherten Ständen ergaben im Test 271 MB.
- **Windows-App nur auf diesem PC.** Laptop, Tablet oder Handy kommen nicht an die Windows-App heran. Dafür gibt es
  die Docker-Variante auf einem Server.
- **iPhone und iPad:** Safari ist noch nicht auf einem echten Gerät getestet, nur in einer Nachbildung. Vor allem das Schreiben
  mit der Bildschirmtastatur und die Aktionen am Codeblock sind dort ungeprüft. Rückmeldungen sind willkommen.
- **JavaScript, das nie fertig wird:** Endlose Schleifen in der Vorschau bricht Tagstep ab. Anderen Code, der hängt (etwa ein
  ungünstiger regulärer Ausdruck), beendet Tagstep nach einigen Sekunden. So lange stehen auch die anderen Vorschauen still, danach kommen
  sie von selbst wieder. Ein Skript, das in einem zweiten Tab läuft, wird dabei mit angehalten.
- **Sehr aufwendiges HTML oder CSS in einer Vorschau** bremst JavaScript in einer anderen. Im ungünstigen Fall hält Tagstep ein
  Skript an, das nur warten musste. Dann hilft „Ausführen“ noch einmal.
- **Microsoft Edge** wird für das App-Fenster gebraucht. Ohne Edge öffnet Tagstep den Standardbrowser. Links zu anderen Webseiten
  öffnen sich aus dem App-Fenster ebenfalls in Edge, auch wenn du einen anderen Standardbrowser eingestellt hast.
- **Eine Installation pro Windows-Benutzer.** Mehrere Benutzerkonten am PC haben getrennte Daten. Öffne Tagstep dort immer über die
  Verknüpfung oder das Symbol, nicht über einen Tab oder ein Lesezeichen im Browser. Läuft Tagstep gerade nicht, könnte unter der
  Adresse ein Programm eines anderen Kontos antworten.
- **Die Datenbank muss auf der lokalen Festplatte liegen**, nicht auf einem Netzlaufwerk. Ein NAS oder USB-Laufwerk
  eignet sich als zusätzliches Sicherungsziel.
- **Rückgängig nur für die letzte Wiederherstellung.** Unter *Einstellungen → Daten und Sicherung* lässt sich die
  letzte Wiederherstellung zurücknehmen. Ältere Zwischenstände liegen als Sicherheitskopie im Sicherungsordner.
- **Docker im Heimnetz ohne HTTPS:** Screenshots einfügen und Arbeiten ohne Verbindung gehen nur über `localhost`,
  über HTTPS oder über Tailscale. Das ist eine Vorgabe der Browser.
- **Passwort vergessen:** In der App lässt es sich noch nicht zurücksetzen, und die Anmeldeseite nennt noch keinen Weg. Ein
  einfacher Weg in der App ist geplant. Bis dahin gibt es eine Notfalllösung von Hand: Du kommst über deine letzte Sicherung
  wieder an die Einträge, **was du danach geschrieben hast, kann fehlen**. Für die Windows-App steht sie in
  [UPDATE-UND-SICHERUNG.md](UPDATE-UND-SICHERUNG.md#passwort-vergessen-windows-app), für Docker melde dich wie in [FEEDBACK.md](FEEDBACK.md) beschrieben, bitte ohne Passwort und ohne Daten.
- **Nicht verschlüsselt:** Einträge, Bilder und Sicherungen liegen unverschlüsselt auf deinem Rechner bzw. Sicherungsziel.
  Das Passwort schützt den Zugang über den Browser, nicht die Dateien. Den Schutz der Dateien übernimmt dein
  Windows-Konto. Ein USB-Stick als Sicherungsziel sollte deshalb nicht herumliegen. Das gilt auch für die
  Sicherungsdatei (.zip) aus den Einstellungen: Sie enthält alle Einträge und Bilder, aber weder Passwort noch
  Anmeldungen. Wer sie außer Haus aufbewahrt, legt sie auf ein verschlüsseltes Laufwerk (z. B. BitLocker To Go).
- **Bilder aus kopierten Webseiten:** Kopierst du Text mit Bildern von einer Webseite, merkt sich der Eintrag nur die
  Adresse der Bilder. Dein Browser lädt sie bei jedem Öffnen von dort, die Webseite sieht dabei deine IP-Adresse, und
  ohne Internet fehlt das Bild. Ein Screenshot mit Strg+V liegt dagegen immer bei deinen Einträgen.
- **Beta:** Bedienung und Funktionen können sich noch ändern. Updates übernehmen deine Einträge, vorher wird automatisch gesichert.
