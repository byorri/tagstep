# Tagstep: Updates und Sicherungen (Windows-App)

Für die Docker-Version steht dasselbe in `INSTALLATION-DOCKER.md`.

## Update

Ab 0.7.0-beta.3 geht das in Tagstep selbst, unter *Einstellungen → Version und Updates*.

**Nach neuen Versionen suchen.** Mit **Jetzt suchen** oder automatisch höchstens einmal am Tag (Tagstep fragt
einmal, ob du das möchtest, und du kannst es dort jederzeit ändern). Gibt es eine neue Version, steht dort, was neu
ist, und an *Einstellungen* erscheint ein Punkt. Abgefragt werden nur die Versionsliste und die signierte
Beschreibung der neuesten Version bei GitHub. GitHub erhält dabei die üblichen Verbindungsdaten, zum Beispiel deine IP-Adresse, und wenn du verbunden bist (nächster Absatz),
dein GitHub-Konto. Mitschriften, Bilder und Lernstand werden nie übertragen. Solange du weder suchst noch
verbindest, baut Tagstep keine Verbindung zu GitHub auf.

**Ab 0.7.0-beta.7 ohne Anmeldung:** Tagstep sucht im öffentlichen Repository `byorri/tagstep` und löscht einen
gespeicherten GitHub-Zugang beim ersten Start. Solange dort noch keine Version veröffentlicht ist, meldet die Suche
„Du hast die neueste Version.“ Neue Versionen bekommst du bis dahin als Dateien und prüfst sie wie unter *Ohne Verbindung zu GitHub*.

**Mit GitHub verbinden** (nur bis 0.7.0-beta.6): Tagstep zeigt einen Code, den du auf
`github.com/login/device` mit deinem eingeladenen Konto eingibst. Die Verbindung darf nur die Beta-Versionen lesen.
Der Zugang liegt in `%LOCALAPPDATA%\LernPilotApp\updates\github-anmeldung.json`, verschlüsselt mit dem Datenschutz von
Windows (DPAPI): Nur dein Windows-Konto auf diesem PC kann ihn lesen. In Sicherungen, Sicherungsdateien, Exporten und
im Protokoll steht er nicht. Ziehst du mit dem ganzen Datenordner auf einen anderen PC um, verbindest du dort neu.
**Verbindung trennen** löscht ihn auf deinem PC; ganz entziehen kannst du ihn bei GitHub unter
*Settings → Applications → Authorized GitHub Apps*. Tagstep funktioniert ohne Verbindung genauso, nur das Suchen und
Laden aus der App geht dann nicht.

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
`manifest-beta.json.sig`. Mit eingeladenem GitHub-Konto lädst du sie im Browser von der Beta-Seite unter *Releases*.
Ohne eingeladenes Konto öffnet sich die Beta-Seite nicht, solange die Beta geschlossen ist; dann bekommst du die
Dateien vom Beta-Team. In Tagstep **Heruntergeladenes Update prüfen …** und alle drei Dateien wählen. Danach gelten dieselben
Prüfungen und Schritte wie oben.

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
   es auf der Beta-Seite unter *Releases* neu laden. Ohne eingeladenes GitHub-Konto bekommst du es vom Beta-Team.
4. Klappt auch das nicht, das Setup der vorigen Version starten, aus demselben Ordner oder von der Beta-Seite.
   Meldet Tagstep danach „Datenbank ist neuer …“, weiter wie unter „Zurück zur vorigen Version“ oben.

Bitte den Ordner `%LOCALAPPDATA%\LernPilotApp` nicht löschen: Darin sind deine Einträge und die Sicherungen. Hilft
nichts davon, melde es wie in [FEEDBACK.md](FEEDBACK.md) beschrieben. Solange dieser Ordner da ist, sind deine Einträge nicht verloren.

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
Passwort setzen. Dann die Sicherungsdatei wie oben wiederherstellen. Das Passwort der neuen Installation gilt weiter;
die Sicherung bringt nur die Inhalte mit.
