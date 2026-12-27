# Tagstep: Updates und Sicherungen (Windows-App)

Für die Docker-Version steht dasselbe in `INSTALLATION-DOCKER.md`.

## Update

Ab 0.7.0-beta.3 geht das in Tagstep selbst, unter *Einstellungen → Version und Updates*.

**Nach neuen Versionen suchen.** Mit **Jetzt suchen** oder automatisch höchstens einmal am Tag (Tagstep fragt
einmal, ob du das möchtest, und du kannst es dort jederzeit ändern). Gibt es eine neue Version, steht dort, was neu
ist, und an *Einstellungen* erscheint ein Punkt. Abgefragt werden nur die Versionsliste und die signierte
Beschreibung der neuesten Version bei GitHub, ein Konto ist dafür nicht nötig. GitHub erhält dabei die üblichen
Verbindungsdaten, zum Beispiel deine IP-Adresse. Mitschriften, Bilder und Lernstand werden nie übertragen. Solange du nicht
suchst, baut Tagstep keine Verbindung zu GitHub auf.

GitHub begrenzt die Zahl der Abfragen je Stunde und Internetanschluss. In einem Schulnetz kann die Grenze erreicht sein, ohne
dass du viel gesucht hast. Tagstep sagt das dann, eine Stunde später geht es wieder.

**Installieren** geht nur direkt am PC, auf dem Tagstep läuft, und erst, wenn du es bestätigst:

1. **Update laden.** Tagstep lädt das Setup und prüft es: Die Update-Information muss mit dem Schlüssel des
   Herausgebers signiert sein, und das Setup muss genau dazu passen. Was nicht passt, wird gelöscht und nicht
   angeboten. Du kannst dabei weiterschreiben.
2. **Jetzt installieren …** oder **Später**. Vor der Installation sendet Tagstep alles, was dieses Fenster noch
   nicht gespeichert hat, schreibt eine Sicherung und prüft sie. Ohne geprüfte Sicherung wird nichts installiert. Der
   Dialog sagt auch, ob es danach mit einem Klick zurückgeht.
3. Tagstep schließt sich, das Setup ersetzt das Programm, danach startet Tagstep von selbst und zeigt das
   Ergebnis. Deine Daten, dein Passwort und deine Einstellungen bleiben, denn sie liegen nicht im Programmordner.

Das Setup hat keine Windows-Codesignatur (siehe [EINSCHRAENKUNGEN.md](EINSCHRAENKUNGEN.md)). Die Signatur des
Herausgebers prüft Tagstep, Windows kennt sie nicht. Blockiert Windows das Setup, zum Beispiel die Intelligente
App-Steuerung, bleibt die bisherige Version installiert und Tagstep meldet das. Bitte schalte dafür keine
Schutzfunktion ab.

**Ohne Verbindung zu GitHub:** Du brauchst drei Dateien derselben Version: das Setup, `manifest-beta.json` und
`manifest-beta.json.sig`. Lade sie, auch auf einem anderen PC, von der Seite
[Releases](https://github.com/byorri/tagstep/releases). In Tagstep **Heruntergeladenes Update prüfen …** und alle drei
Dateien wählen. Danach gelten dieselben Prüfungen und Schritte wie oben.

**Bricht ein Update mittendrin ab:** siehe [Wenn ein Update abbricht](#wenn-ein-update-abbricht).

**Ganz von Hand** geht es weiterhin: Das neue Setup starten. Tagstep muss vorher nicht beendet werden, das Setup
beendet es selbst, dabei wird noch gesichert.

Beim ersten Start der neuen Version legt Tagstep außerdem automatisch eine Sicherung des alten Stands an
(`…-vor-<Version>.sqlite`). Erst danach passt es die Datenbank an. Schlägt die Anpassung fehl, bleibt die Datenbank
unverändert und Tagstep sagt, was los ist.

**Aus LernPilot wurde Tagstep:** Ab 0.7.0-beta.4 heißt die App Tagstep. Du bekommst den neuen Namen mit einem gewöhnlichen
Update. Einträge, Bilder, Versionen, Passwort und Einstellungen bleiben, ebenso Autostart und Desktop-Verknüpfung, wenn du sie
gewählt hattest; sie tragen danach den neuen Namen. Eine selbst an die Taskleiste geheftete Verknüpfung funktioniert weiter,
behält aber ihren alten Namen. Der Programmordner `LernPilot` und der Datenordner `LernPilotApp` heißen weiter wie bisher.

**Zurück zur vorigen Version:** Unter *Version und Updates* steht **<vorige Version> wieder installieren …**, wenn zwei
Dinge zutreffen: Das Setup der vorigen Version liegt in Tagstep vor (beim Laden aus der App wird es mitgeladen), und
das Datenformat hat sich nicht geändert. Sonst das alte Setup von Hand installieren (bis 0.7.0-beta.3 heißt es
`LernPilot-Setup-<Version>.exe`). Meldet Tagstep dann
„Datenbank ist neuer …“, über **Sicherung wiederherstellen …** den Stand `…-vor-<neue Version>.sqlite` wählen.

## Wenn ein Update abbricht

Stromausfall, PC aus oder Setup beendet, während Tagstep installiert wurde: **Deine Einträge sind davon nicht
betroffen.** Sie liegen in einem anderen Ordner als das Programm, und vor dem Update wurde eine Sicherung geschrieben.
Es kann aber sein, dass das Programm nur halb ersetzt ist und Tagstep nicht mehr startet. So geht es weiter:

1. PC neu starten, falls noch nicht geschehen, und Tagstep öffnen. Startet es, ist alles in Ordnung: Unter
   *Einstellungen → Version und Updates* steht, welche Version läuft. Ist es noch die alte, dort noch einmal
   installieren.
2. Startet Tagstep nicht: im Explorer oben in die Adresszeile `%LOCALAPPDATA%\LernPilotApp\updates` eingeben und
   Enter drücken. Dort liegt `Tagstep-Setup-<neue Version>.exe`. Doppelklick und durchklicken wie bei der ersten
   Installation. Das Setup ersetzt das Programm vollständig, danach ist Tagstep mit allen Einträgen wieder da.
3. Liegt dort kein Setup (zum Beispiel, weil du es von Hand geladen hattest): dasselbe Setup noch einmal starten oder
   es unter [Releases](https://github.com/byorri/tagstep/releases) neu laden.
4. Klappt auch das nicht, das Setup der vorigen Version starten, aus demselben Ordner oder von derselben Seite.
   Meldet Tagstep danach „Datenbank ist neuer …“, weiter wie unter „Zurück zur vorigen Version“ oben.

Bitte den Ordner `%LOCALAPPDATA%\LernPilotApp` nicht löschen: Darin sind deine Einträge und die Sicherungen. Hilft
nichts davon, melde es wie in [FEEDBACK.md](FEEDBACK.md) beschrieben. Solange dieser Ordner da ist, sind deine Einträge nicht verloren.

## Wenn der erste Start zu lange dauert

Beim ersten Start einer neuen Version kopiert Tagstep die Datenbank und prüft die Kopie. Bei einer sehr großen Datenbank, etwa ab
1 GB, auf einem langsamen PC auch früher, kann das länger als 90 Sekunden dauern. Die Windows-App bricht dann ab und meldet „Der
Server hat sich nach 90 Sekunden nicht gemeldet“. Deine Einträge sind davon nicht betroffen: Die Datenbank wird erst nach der
geprüften Kopie verändert.

1. In der Meldung **Nein** wählen. Du brauchst keine Sicherung wiederherzustellen.
2. Andere Programme schließen und Tagstep noch einmal starten. Das reicht, wenn der PC gerade beschäftigt war, zum Beispiel direkt
   nach dem Einschalten.
3. Bleibt es dabei, das Setup der vorigen Version starten. Es liegt in `%LOCALAPPDATA%\LernPilotApp\updates`, wenn du aus der App
   aktualisiert hast, sonst unter [Releases](https://github.com/byorri/tagstep/releases). Danach läuft Tagstep wieder wie vorher.
4. Melde es bitte wie in [FEEDBACK.md](FEEDBACK.md) beschrieben, mit der Größe der Datei `lernpilot.db` im Datenordner. Die Datei
   selbst bitte nicht mitschicken.

In Docker gibt es diese Grenze nicht, der erste Start dauert dort nur länger.

## Sicherungen

Automatisch, ohne dein Zutun:

- jede Stunde, wenn sich etwas geändert hat, und beim Beenden,
- vor jedem Update,
- vor dem Wiederherstellen (der Stand, der ersetzt wird).

Sie liegen in `%LOCALAPPDATA%\LernPilotApp\backups`. Aufbewahrt werden alles der letzten 48 Stunden, dann ein Stand
pro Tag für 30 Tage, pro Woche für ein halbes Jahr und pro Monat unbegrenzt.

**Zweites Ziel einrichten (empfohlen):** Eine Sicherung auf derselben Festplatte hilft nicht, wenn die Festplatte
ausfällt. Unter *Einstellungen → Daten und Sicherung → Weitere Sicherungsziele* einen leeren Ordner auf einer USB-Platte
oder einem NAS eintragen, zum Beispiel `E:\Tagstep-Sicherung` oder `\\nas\sicherung\Tagstep`. Tagstep prüft
den Ordner, schreibt sofort eine erste Sicherung und zeigt für jedes Ziel, wann es zuletzt geklappt hat. Ist das
Ziel einmal nicht erreichbar (Platte abgesteckt, NAS aus), wird es beim nächsten Mal nachgeholt.

**Sicherungsdatei:** *Einstellungen → Daten und Sicherung → Sicherungsdatei herunterladen* gibt eine Datei mit
allen Mitschriften, Bildern, Anhängen, Markierungen, Fragen, Wiederholungen, Versionen und Einstellungen. Sie passt
auf jede Installation, auch auf Tagstep in Docker. Sie ist nicht verschlüsselt und enthält weder dein Passwort
noch Anmeldungen. Bewahre sie auf wie ein Fotoalbum: nicht offen teilen, am besten auf einem verschlüsselten
Laufwerk (zum Beispiel BitLocker To Go auf dem USB-Stick).

Ein Export als ZIP (*Einstellungen → Daten und Sicherung → Export zum Lesen*) ist zusätzlich lesbar ohne Tagstep:
Markdown-Dateien und Bilder. Zum Wiederherstellen taugt er nicht.

## Wiederherstellen

In Tagstep unter *Einstellungen → Daten und Sicherung → Wiederherstellen …*:

1. **Quelle wählen:** eine automatische Sicherung, eine Sicherung von vor einem Update, einen Stand auf dem zweiten
   Ziel oder eine Sicherungsdatei. Unvollständige oder beschädigte Stände sind markiert.
2. **Prüfung:** Tagstep prüft die Sicherung, ohne etwas zu ändern, und zeigt, was drin ist und was seitdem neu
   geschrieben wurde.
3. **Bestätigen** mit deinem Passwort.
4. **Ergebnis:** Vorher wird der jetzige Stand als Sicherheitskopie gesichert. Klappt etwas nicht, bleibt alles wie
   vorher. Mit **Rückgängig machen** kommt der vorherige Stand zurück, auch später noch über *Einstellungen → Daten
   und Sicherung → Letzte Wiederherstellung*.

Andere geöffnete Geräte laden danach den neuen Stand. Was dort noch nicht gesendet war, landet unter „Versionen“ als
Kopie.

**Wenn Tagstep nicht mehr startet:** Rechtsklick auf das Tagstep-Symbol im Infobereich → **Sicherung
wiederherstellen …**, dann einen Stand (`lernpilot-<Datum>T<Uhrzeit>Z.sqlite`, Uhrzeit in UTC, im Ordner `db`) oder
eine Sicherungsdatei (`.zip`) wählen und bestätigen. Tagstep beendet sich kurz, stellt wieder her, prüft die
Datenbank und startet neu. Der ersetzte Stand bleibt auch hier als Sicherheitskopie erhalten.

**Auf einem neuen PC oder beim Umzug zwischen Windows-App und Docker:** Tagstep installieren, einmal starten und ein
Passwort setzen. Erst danach die Sicherungsdatei wie oben wiederherstellen. Das Passwort der neuen Installation gilt weiter;
die Sicherung bringt nur die Inhalte mit.

## Passwort vergessen

Ein neues Passwort legst du direkt am PC fest, auf dem Tagstep läuft, angemeldet mit deinem Windows-Konto. Das alte brauchst du
dafür nicht.

1. Auf der Anmeldeseite **Passwort vergessen?** wählen. Oder: Rechtsklick auf das Tagstep-Symbol im Infobereich →
   **Passwort zurücksetzen …**. Dafür muss kein Fenster von Tagstep offen sein.
2. Im Fenster **Neues Passwort festlegen** das neue Passwort zweimal eingeben und **Passwort ändern** wählen.
3. Mit dem neuen Passwort anmelden.

Einträge, Bilder, Versionen und Sicherungen bleiben unverändert. Alle Geräte werden abgemeldet und melden sich mit dem neuen
Passwort wieder an. Was ein Gerät noch nicht gesendet hat, bleibt dort und wird nach der Anmeldung gesendet. Unter *Einstellungen →
Zugang und Sicherheit* steht danach, wann das Passwort am Rechner zurückgesetzt wurde.

Vom Handy oder von einem anderen Rechner aus geht das absichtlich nicht. Öffnet sich das Fenster, ohne dass du es wolltest, wähle
**Abbrechen**. Das bisherige Passwort bleibt gültig.

### Notfalllösung von Hand

Nur falls der Weg oben nicht geht, zum Beispiel weil die Datenbank beschädigt ist. Du beginnst mit einem frischen Datenordner und holst
deine letzte Sicherung zurück.

> **Möglicher Datenverlust:** Was nach der letzten Sicherung geschrieben oder eingefügt wurde, fehlt. Tagstep sichert jede Stunde und
> beim Beenden. Mehr kann fehlen, wenn Tagstep oder der PC abgestürzt ist, wenn die letzten Sicherungen fehlgeschlagen sind oder wenn
> das Fenster zuletzt nur „lokal gespeichert“ anzeigte.

1. Tagstep über das Symbol im Infobereich **Beenden**. Dabei legt es noch eine Sicherung an, wenn sich etwas geändert hat. Läuft es
   gerade nicht, starte es vorher einmal, auch ohne dich anzumelden.
2. Im Explorer oben in die Adresszeile `%LOCALAPPDATA%` eingeben und Enter drücken. Den Ordner `LernPilotApp` in
   `LernPilotApp-alt` umbenennen.
3. Tagstep starten. Es ist noch leer. Zuerst ein neues Passwort festlegen.
4. Rechtsklick auf das Symbol im Infobereich → **Sicherung wiederherstellen …** und im Ordner
   `%LOCALAPPDATA%\LernPilotApp-alt\backups\db` die Datei mit dem neuesten Änderungsdatum wählen.
5. Die letzten Tage vergleichen und weitere Sicherungsziele unter *Einstellungen → Daten und Sicherung* neu eintragen.

**Zurück zum alten Stand:** Tagstep beenden, den neuen Ordner `LernPilotApp` in `LernPilotApp-neu` umbenennen und `LernPilotApp-alt`
wieder in `LernPilotApp`.

Der alte Ordner bleibt unverändert. Behalte ihn, bis du alles kontrolliert hast. Fehlt etwas, melde dich wie in
[FEEDBACK.md](FEEDBACK.md) beschrieben, bevor du ihn löschst. Er enthält deine Einträge unverschlüsselt.
