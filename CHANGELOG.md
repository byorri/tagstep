# Änderungen

Jede Version hat hier einen Abschnitt. `tools/release/freigeben.mjs` übernimmt ihn als Versionshinweis.

## [0.7.0-beta.11] – 2027-01-01

Erste Version aus dem automatisierten Release-Ablauf. An den Funktionen ändert sich nichts.

Sicherheit:
- Die mitgelieferte Bibliothek minimatch ist auf 11.0.31 aktualisiert
  ([GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr)).

Geändert:
- **Signatur der Updates:** Sie entsteht jetzt auf GitHub in einem privaten Freigabe-Repository statt auf dem PC der Projektleitung,
  erst nach deren ausdrücklicher Freigabe. Der Notfallschlüssel bleibt offline. Das Windows-Setup ist weiterhin nicht digital signiert.

## [0.7.0-beta.10] – 2026-12-28

0.7.0-beta.9 wurde nicht veröffentlicht. Bei der letzten Prüfung davor fiel die folgende Sicherheitslücke auf. 0.7.0-beta.10 enthält alles,
was für beta.9 geplant war, und die Korrektur.

Sicherheit:

Diese Version schließt eine Sicherheitslücke, die auch in 0.7.0-beta.8 und früheren Versionen steckt.
- **Passwort raten:** Nach zehn falschen Passwörtern gilt eine Pause von 15 Minuten. Sie zählte aber für jede Absenderadresse einzeln. Ein
  Programm auf demselben PC, auch aus einem anderen Konto, konnte die Adresse ständig wechseln und so ohne Pause weiterraten, etwa 25-mal in
  der Sekunde. Im Heimnetz ging das nur mit mehreren Adressen. Jetzt zählen alle unbekannten Geräte zusammen, gleich von welcher Adresse.
- **Besitzer ausgesperrt:** Umgekehrt konnte jemand mit absichtlich falschen Passwörtern auch dich aussperren, wenn eure Anfragen von
  derselben Adresse kamen, also am selben PC, bei Docker oder hinter einem Reverse-Proxy. Jetzt zählt jedes Gerät für sich, das mit dem
  jetzigen Passwort schon einmal angemeldet war. Für ein neues Gerät gibt es während einer Sperre einen Anmeldecode auf dem Rechner, auf dem
  Tagstep läuft. In der Windows-App ist er schon eingetragen, wenn du Tagstep über das Startmenü öffnest.
- **Eine Zählung für alles:** Anmelden, Passwort ändern und Wiederherstellen teilen sich die Pause. Ein neues Passwort gilt sofort, auch wenn
  das alte gerade gesperrt ist.
- **Große Anfragen:** Ohne Anmeldung nimmt Tagstep nur noch kleine Anfragen an.

Was du tun solltest:
- **Bald aktualisieren,** besonders wenn mehrere Personen ein Konto an diesem PC haben oder andere Geräte Tagstep erreichen.
- **Ist dein Passwort kurz oder einfach,** ändere es danach in den Einstellungen. Das meldet alle Geräte ab. Tagstep zeigt keine
  Anmeldeversuche an, ein erfolgreicher wäre dir also nicht aufgefallen.

Neu:
- **Passwort vergessen:** Ein neues Passwort lässt sich jetzt direkt an dem Rechner festlegen, auf dem Tagstep läuft. In der Windows-App
  über „Passwort vergessen?“ auf der Anmeldeseite oder über das Symbol im Infobereich, bei Docker und beim Start aus dem Quellcode mit
  einem Befehl. Einträge, Bilder, Versionen und Sicherungen bleiben unverändert, alle Geräte melden sich danach neu an. Von einem anderen
  Gerät aus geht es absichtlich nicht.
- **Letzte Änderung des Passworts:** Unter *Einstellungen → Zugang und Sicherheit* steht, wann das Passwort zuletzt geändert wurde und
  ob es am Rechner zurückgesetzt wurde.
- **Autostart in den Einstellungen:** In der Windows-App schaltest du unter *Einstellungen → Windows-App* ein und aus, ob Tagstep beim
  Anmelden an Windows startet. Dort steht der tatsächliche Stand, auch wenn der Autostart in Windows selbst ausgeschaltet ist.
- **Umwandeln:** Schreib im Unterricht einfach mit und ordne später. Ein markierter Satz, ein Absatz oder mehrere Blöcke werden zu Text,
  Überschrift, Frage, Merksatz, Fehler, Tipp, Erklärung, Aufzählung, nummerierter Liste oder Codeblock: über die Werkzeugleiste, die Leiste
  am markierten Text, das Blockmenü am Griff ⋮⋮ oder Strg + Umschalt + 1 bis 5. Inhalt und Formatierung bleiben erhalten. Würde etwas
  entfallen, etwa der Termin einer Frage, fragt Tagstep vorher. Strg + Z nimmt jede Umwandlung in einem Schritt zurück.

Geändert:
- **Markierter Text in der Werkzeugleiste:** *Merksatz* und die anderen Markierungen wandeln genau das Markierte um, bisher immer den ganzen
  Absatz. *Überschrift* und *Code* wandeln markierten Text um, statt einen leeren Block darunter einzufügen, *Überschrift* auch den Absatz
  mit dem Cursor.
- **Bewertungen beim Wiederholen** bleiben erhalten, wenn eine Karte zu Text und später wieder zur Karte wird.

Behoben:
- **Verdeckte Werkzeugleiste:** Wer Text in der ersten Zeile markierte, kam nicht mehr an *Frage*, *Merksatz* und die anderen Markierungen,
  weil die Leiste am markierten Text darüber lag. Sie steht jetzt darunter.
- **Quelle ging verloren:** Wurde eine Erklärung wieder zu Text, verschwand die eingetragene Quelle ohne Hinweis. Jetzt steht sie am Ende
  des Textes.
- **Blockmenü auf dem Handy:** Die ersten Einträge langer Untermenüs lagen unter der Kopfzeile, und die Leiste am markierten Text ragte aus
  dem Bild.
- **Links in der Windows-App:** Links zu anderen Seiten öffnen sich jetzt in dem Browser, der in Windows als Standard festgelegt ist, statt
  immer in Edge.
- **Unscharfe Schrift unter Windows:** Bei vergrößerter Anzeige, etwa 150 %, sind die Fenster und Meldungen der Windows-App jetzt scharf.

Das bleibt gleich:
- Einträge, Bilder, Versionen, Passwort, Einstellungen, Sicherungen und der gewählte Autostart. Es gibt keine Datenumstellung.
  Angemeldete Geräte bleiben angemeldet.

Update von 0.7.0-beta.3 oder neuer:
- **Windows:** in der App unter Einstellungen → Version und Updates, oder `Tagstep-Setup-0.7.0-beta.10.exe` von Hand starten.
- **Docker:** `docker load -i lernpilot-0.7.0-beta.10-<amd64|arm64>.tar` und `docker compose up -d`. An `docker-compose.yml` und
  `.env` ist nichts zu ändern, außer dort steht eine feste Version.
- **Zurück zu 0.7.0-beta.8** geht mit denselben Daten.

## [0.7.0-beta.8] – 2026-12-27

Sicherheit:

Diese Version schließt zwei Sicherheitslücken. Sie betreffen PCs, auf denen mehrere Personen ein eigenes Konto haben, und stecken in
allen früheren Versionen. Aus dem Netz ließen sie sich nicht ausnutzen, solange niemand den Port weiterleitet.
- **Erstes Passwort:** Solange noch keines festgelegt war, konnte ein anderes Konto am PC es festlegen und danach mitlesen. Jetzt gehört
  dazu ein Einrichtungscode, den nur dein Konto lesen kann. In der Windows-App musst du nichts eintippen, sie übernimmt ihn selbst. Bei
  einer Installation aus dem Quellcode steht er im Fenster des Servers, in Docker wie bisher im Protokoll.
- **Fremdes Programm unter derselben Adresse:** `localhost` steht für zwei Adressen, Tagstep belegte nur eine. Ein Programm eines anderen
  Kontos konnte die zweite belegen, deine Anmeldung abfangen und damit deine Einträge lesen und ändern. Jetzt belegt Tagstep beide, und das
  Fenster öffnet sich nur zu dem Server, den die Windows-App selbst gestartet hat. Ist keine Adresse ganz frei, startet Tagstep nicht
  und nennt den Grund.

Was du tun solltest:
- **Teilst du den PC mit anderen,** ändere nach dem Update einmal das Passwort in den Einstellungen. Das meldet alle Geräte ab, auch eine
  Anmeldung, die jemand abgefangen hätte.
- **Öffne Tagstep über die Verknüpfung oder das Symbol,** nicht über ein Lesezeichen im Browser. In Docker auf einem Server mit
  mehreren Konten nimm dort `http://127.0.0.1:8430` statt `localhost`.

Geändert:
- Beim Beenden, Wiederherstellen und Aktualisieren schließt sich zuerst das Fenster und dann der Server.
- Nach falschen Einrichtungscodes gibt es keine Wartezeit mehr. Sonst könnte ein anderes Konto dich damit aussperren.

Das bleibt gleich:
- Einträge, Bilder, Versionen, Passwort, Einstellungen und Sicherungen. Es gibt keine Datenumstellung.

Update von 0.7.0-beta.3 oder neuer:
- **Windows:** in der App unter Einstellungen → Version und Updates, oder `Tagstep-Setup-0.7.0-beta.8.exe` von Hand starten.
- **Docker:** `docker load -i lernpilot-0.7.0-beta.8-<amd64|arm64>.tar` und `docker compose up -d`. An `docker-compose.yml` und
  `.env` ist nichts zu ändern, außer dort steht eine feste Version.
- **Zurück zu 0.7.0-beta.7** geht mit denselben Daten. Dort sind beide Lücken aber wieder offen.

## [0.7.0-beta.7] – 2026-12-26

Geändert:
- **Updates ohne GitHub-Konto:** Tagstep sucht neue Versionen jetzt im öffentlichen Repository `byorri/tagstep`. Eine Anmeldung bei GitHub
  gibt es nicht mehr. Eine gespeicherte Anmeldung löscht Tagstep beim ersten Start.
- Gehst du danach auf 0.7.0-beta.6 zurück, verbindest du GitHub dort neu.

Behoben:
- **Zu viele Abfragen:** GitHub erlaubt nur eine begrenzte Zahl je Stunde und Internetanschluss. Tagstep sagt das jetzt, statt zur Anmeldung
  zu raten.
- **Abgelaufene Freigabe:** Tagstep nennt das Datum, statt die Version als nicht vertrauenswürdig zu melden. Geladen oder installiert wird
  sie weiterhin nicht.
- **Fehlerbericht:** Er wartet jetzt auf die Zahl der ungesendeten Änderungen. Vorher konnte dort kurz „nicht feststellbar“ stehen.

Lizenzen:
- **Grafiken und Logos:** Die eigenen Grafiken stehen jetzt ausdrücklich wie der Quellcode unter der AGPL-3.0-only. Kennzeichenrechte
  an den Namen und Logos von Tagstep und byorri. umfasst die Lizenz nicht. Das steht in den Lizenzhinweisen und im Lizenztext.
- **Hinweise zu Software anderer** nennen jetzt auch die Urheber der Syntaxhervorhebung, der Farbschemata für Code und der Teile, die
  der Formatierer Prettier mitbringt.
- **GLSL-Codeblöcke** haben weniger Farben. Die Vorlage dafür hatte keine Lizenzangabe und ist nicht mehr enthalten. Der Text in den
  Blöcken bleibt, wie er ist.

Bekannt:
- **Abgebrochene Installation:** Geht der PC aus, während das Setup läuft, startet Tagstep danach möglicherweise nicht. Führe dasselbe
  Setup noch einmal aus. Nach einem Update aus der App liegt es in `%LOCALAPPDATA%\LernPilotApp\updates`. Einträge, Bilder und Sicherungen
  liegen in einem eigenen Ordner und bleiben erhalten.

## [0.7.0-beta.6] – 2026-12-26

Neu:
- **Fehlerbericht:** Unter „Über Tagstep“ und auf der Fehlerseite stellt Tagstep technische Angaben zusammen. Du siehst vorher den
  ganzen Text und kopierst oder speicherst ihn selbst, gesendet wird nichts. Mitschriften, Titel, Bilder, Passwörter und Ordnernamen
  stehen nicht darin.
- **Hinweis auf fehlende Sicherungen:** Schlägt die Sicherung fehl, steht das neben „Gespeichert“. Für ein weiteres Sicherungsziel
  erscheint der Hinweis erst, wenn die letzte Kopie dort älter als 24 Stunden ist.
- **Fehlerseite:** Geht bei der Anzeige etwas schief, bleibt nicht mehr das ganze Fenster leer. Du siehst, was auf dem Server liegt und
  was nur auf diesem Gerät, und kannst den Text mitnehmen.
- **Über Tagstep:** Am Ende der Einstellungen stehen jetzt Version, Lizenz und Entwickler zusammen, dazu Quellcode, Feedback und
  Kontakt. Die Lizenztexte sind von „Version und Updates“ hierher umgezogen. Feedback führt wie bisher zur Anleitung im privaten
  Beta-Bereich. Das Logo „byorri.“ steht für den Entwickler und führt zu seiner Website, auch unter der Anmeldung.
- **Setup:** Das Installationsprogramm zeigt Logo und Symbol von Tagstep und richtet sich nach dem hellen oder dunklen Design von
  Windows.

Behoben:
- **Hängende Skripte in Vorschau und Spielwiese** enden jetzt wirklich, auch im Browser im Hintergrund. Danach kommen die Vorschauen
  zurück, und ein wartendes Skript startet von selbst. Neu laden ist nicht mehr nötig.
- **Falsche Meldung „Ohne Verbindung“** in einem zweiten Tab, während ein Skript hängt. Aufwendiges HTML und CSS neben einem Skript führt
  auch nicht mehr zu „JavaScript ist abgeschaltet“.
- **Text ging verloren,** wenn der Speicher des Browsers voll und der Server nicht erreichbar war und du dann den Tag gewechselt hast.
- **Text kam nicht auf den Server,** wenn der Browser seinen Speicher ganz gesperrt hatte. Jetzt wird er trotzdem gesendet.
- **Falsche Speicherbestätigung:** „Offline, lokal gespeichert“ stand auch dann da, wenn der Browser nichts speichern konnte. Jetzt steht
  dort „Offline, nicht gespeichert“. „Lokal gespeichert“ erscheint nur, wenn der Text wirklich auf dem Gerät liegt. Auch andere Hinweise
  nennen die Mitschrift nicht mehr gespeichert, ohne es zu wissen.
- **„Offline“ auf einem PC ohne Netzwerk,** obwohl Tagstep auf demselben PC läuft und speichert. Jetzt zählt, ob der eigene Server antwortet.
- **Kopieren:** Lehnt der Browser es ab, sagt Tagstep das, statt „Kopiert“ zu melden. Ohne HTTPS behalten kopierte Blöcke wieder ihr
  Format.
- **Installation aus dem Quellcode unter Windows:** Wer das Fenster des Servers schließt, bekommt vorher noch eine Sicherung.

Sicherheit:
- **Node.js 24.24.0** im Windows-Paket, mit den Sicherheitskorrekturen vom Dezember. Das Docker-Image enthält diese
  Version schon länger.

Das bleibt gleich:
- Einträge, Bilder, Versionen, Passwort, Einstellungen und Sicherungen. Es gibt keine Datenumstellung.

Update von 0.7.0-beta.3, beta.4 oder beta.5:
- **Windows:** in der App unter Einstellungen → Version und Updates, oder `Tagstep-Setup-0.7.0-beta.6.exe` von Hand starten.
- **Docker:** `docker load -i lernpilot-0.7.0-beta.6-<amd64|arm64>.tar` und `docker compose up -d`. An `docker-compose.yml` und
  `.env` ist nichts zu ändern, außer dort steht eine feste Version.
- **Danach** alle offenen Tagstep-Fenster einmal neu laden.
- **Zurück zu 0.7.0-beta.5** geht mit denselben Daten, in der App oder mit dem alten Setup von Hand.

Bekannte Einschränkungen: Safari auf einem echten iPhone ist noch nicht getestet, nur in einer Nachbildung. Sonst unverändert, siehe
0.7.0-beta.3.

## [0.7.0-beta.5] – 2026-12-25

Neu:
- **Live-Vorschau direkt am Codeblock:** HTML-, CSS- und JavaScript-Blöcke haben neben „Ausprobieren“ die Aktion „Vorschau“. Sie
  setzt das Ergebnis unter den Code oder rechts daneben. Gibt es im Abschnitt schon eine Vorschau, führt „Vorschau“ dorthin.
  Verschoben wird sie nur, wenn du es auswählst.
- **Handy und Tablet:** Die Aktionen stehen bei diesen Blöcken in einem eigenen Streifen unter dem Code. Sie verdecken nichts mehr
  und zeigen alle ihren Namen. Die Blöcke sind dort dafür etwas höher.
- **/-Menü und Hilfe:** Beide Einträge zur Live-Vorschau stehen gleich nach „Codeblock“. Die Hilfe erklärt Live-Vorschau und
  Spielwiese.

Behoben:
- **Überflüssige Konfliktkopien:** Wer direkt nach dem Tippen den Tag wechselte, fand unter „Versionen“ oft eine Kopie „Konflikt“ mit
  demselben Text. Der letzte Stand wurde doppelt gesendet, jetzt nur noch einmal.
- **Zwei Fenster im selben Browser:** War Tagstep zweimal offen, konnte das zweite Fenster einen älteren Stand des Tages senden, in
  dem du gerade schreibst. Dein Text landete dann unter „Versionen“, im Tag stand der ältere. Jetzt sendet nur das Fenster, in dem
  der Tag offen ist. Echte Konflikte, etwa zwischen zwei Geräten, werden weiter als Kopie aufbewahrt.
- Beim Darüberfahren wurden die Knöpfe „Formatieren“ und „Code kopieren“ breiter, die Nachbarn sprangen zur Seite.
- Die Knöpfe am Codeblock blieben beim Drehen des Handys oder beim Ändern der Fensterbreite an der alten Stelle stehen.

Das bleibt gleich:
- Einträge, Bilder, Versionen, Passwort, Einstellungen und Sicherungen. Es gibt keine Datenumstellung. Schon vorhandene
  Konfliktkopien bleiben unter „Versionen“ stehen.

Update von 0.7.0-beta.4 oder beta.3:
- **Windows:** in der App unter Einstellungen → Version und Updates, oder `Tagstep-Setup-0.7.0-beta.5.exe` von Hand starten.
- **Docker:** `docker load -i lernpilot-0.7.0-beta.5-<amd64|arm64>.tar` und `docker compose up -d`. An `docker-compose.yml` und
  `.env` ist nichts zu ändern, außer dort steht eine feste Version.
- **Danach** alle offenen Tagstep-Fenster einmal neu laden.
- **Zurück zu 0.7.0-beta.4** geht mit denselben Daten, in der App oder mit dem alten Setup von Hand.

Bekannte Einschränkungen: Safari auf einem echten iPhone ist noch nicht getestet, nur in einer Nachbildung. Sonst unverändert, siehe
0.7.0-beta.3.

## [0.7.0-beta.4] – 2026-12-25

**Aus LernPilot wird Tagstep.** Neuer Name, neues Symbol, sonst dieselbe App. Diese Version schließt außerdem eine
Sicherheitslücke, bitte aktualisiere bald.

Neu:
- **Name und Symbol** in der App, im Setup, in den Verknüpfungen und unter *Installierte Apps*.
- **Lizenz:** Tagstep ist freie Software unter der AGPL-3.0-only. Urheberrecht, Lizenztext und die Lizenzen der verwendeten
  Pakete stehen unter Einstellungen → Version und Updates.
- **Neue Dateinamen** beim Herunterladen: `tagstep-sicherung-…zip` und `tagstep-export-…zip`. Ältere Sicherungen lassen sich
  weiter einspielen.

Behoben:
- **Sicherheit (0.7.0-beta.2 und beta.3 betroffen):** Eine angemeldete Person konnte beim Prüfen einer Sicherung auch eine
  `.sqlite`-Datei außerhalb des Sicherungsordners angeben und mit dem Passwort einspielen. Ohne Anmeldung war das nicht möglich.
  Jetzt gelten nur noch Namen aus der Liste.
- **Passwort:** Nach zehn falschen Versuchen gilt die Pause von 15 Minuten auch beim Ändern des Passworts und beim
  Wiederherstellen, nicht nur bei der Anmeldung.
- **Offline:** Wer die Lizenztexte der Pakete in einem eigenen Tab geöffnet hatte, sah sie danach ohne Verbindung statt der App.

Das bleibt gleich:
- Einträge, Bilder, Versionen, Passwort, Einstellungen, Sicherungen, Adresse und Autostart. Es gibt keine Datenumstellung.
- Ordner und technische Namen wie `LernPilotApp`, `LERNPILOT_…` und `lernpilot.db`. Daran erkennt das Update deine Daten.

Update von 0.7.0-beta.3:
- **Windows:** in der App unter Einstellungen → Version und Updates, oder `Tagstep-Setup-0.7.0-beta.4.exe` von Hand starten.
  Das Setup ersetzt die Verknüpfungen „LernPilot“ durch „Tagstep“. Selbst angeheftete Symbole in der Taskleiste funktionieren
  weiter und behalten ihren alten Namen.
- **Docker:** wie gewohnt `docker load -i lernpilot-0.7.0-beta.4-<amd64|arm64>.tar` und `docker compose up -d`. An
  `docker-compose.yml` und `.env` ist nichts zu ändern.
- **Als Web-App installiert:** Edge und Chrome übernehmen Name und Symbol nach und nach selbst. Auf dem iPhone nur, wenn du
  Tagstep neu zum Home-Bildschirm hinzufügst; vorher einmal online öffnen und „Gespeichert“ abwarten.
- **Zurück zu 0.7.0-beta.3** geht mit denselben Daten: in der App, wenn deren Setup dort geladen wurde, sonst mit dem alten Setup
  von Hand. Die Sicherheitslücke ist dort noch offen.

Bekannte Einschränkungen: unverändert, siehe 0.7.0-beta.3.

## [0.7.0-beta.3] – 2026-12-24

Neu:
- **Updates in der App** (Einstellungen → Version und Updates): nach neuen Versionen suchen, von Hand oder höchstens
  einmal am Tag, mit lesbaren Änderungen. Die Windows-App lädt das Update, prüft die Herausgeber-Signatur und
  installiert erst, wenn du es bestätigst. Vorher wird alles gesendet, gesichert und die Sicherung geprüft. Danach
  startet LernPilot von selbst und zeigt das Ergebnis. Zurück zur vorigen Version geht es mit einem Klick, wenn deren
  Setup in LernPilot vorliegt und beide Versionen dasselbe Datenformat haben.
- **Mit GitHub verbinden**, solange die Beta nicht öffentlich ist: freiwillig, mit einem Code, nur Lesen der
  Beta-Versionen, jederzeit trennbar. Ohne Verbindung prüft LernPilot auch Update-Dateien, die du selbst im Browser
  geladen oder vom Beta-Team bekommen hast.
- **Docker:** Hinweis auf neue Versionen mit den passenden Befehlen. LernPilot greift nicht auf Docker zu.

Behoben:
- **Spielwiese:** Der Selbsttest beim Öffnen meldet nicht mehr „srcdoc wird nicht angezeigt“.
- **Tagesansicht:** Überschriften und markierte Blöcke in der Randleiste zeigen Code-Text wieder vollständig.
- **Wochenübersicht:** „1 Bild“ und „1 offene Frage“ statt Mehrzahl.
- **Live-Vorschau:** Der Hinweis unter der Vorschau hat wieder seinen Abstand und die kleinere Schrift.

Update von 0.7.0-beta.2:
- **Windows:** dieses eine Mal noch `LernPilot-Setup-0.7.0-beta.3.exe` von Hand starten. Ab dann geht es in der App.
- **Docker:** wie gewohnt `docker load -i lernpilot-0.7.0-beta.3-<amd64|arm64>.tar` und `docker compose up -d`.
- Einträge, Passwort und Einstellungen bleiben, vorher wird automatisch gesichert.

Bekannte Einschränkungen:
- **Keine Windows-Codesignatur:** SmartScreen warnt beim Setup. Ist die Intelligente App-Steuerung (Smart App Control)
  eingeschaltet, kann Windows das Setup blockieren, auch bei Updates aus der App. Dann bleibt die bisherige Version
  installiert. Bitte dafür keine Schutzfunktion abschalten; Docker ist die Alternative.
- **Ohne eingeladenes GitHub-Konto** kannst du Updates weder in der App noch im Browser herunterladen, denn die
  Beta-Seite ist nicht öffentlich. Du bekommst die Dateien dann vom Beta-Team und lässt sie in LernPilot prüfen.
- **Der GitHub-Zugang** darf nur die Beta-Versionen lesen und steht in keiner automatischen Sicherung und keiner
  Sicherungsdatei. Unter Windows ist er mit dem Datenschutz von Windows (DPAPI) an dein Benutzerkonto gebunden, in
  Docker schützen ihn nur die Dateirechte. Programme, die unter deinem Konto laufen, und Administratoren des
  Docker-Servers kann beides nicht abhalten.
- **Zurück mit einem Klick** setzt voraus, dass das Setup der vorigen Version in LernPilot vorliegt und das Datenformat
  gleich ist. Beim Laden aus der App holt LernPilot dieses Setup mit; ob der Rückweg bereitsteht, steht vor dem
  Installieren im Dialog. Von beta.3 zurück auf 0.7.0-beta.2 geht es nur von Hand mit dem alten Setup.
- **Bricht ein Update mittendrin ab** (PC aus), startet LernPilot eventuell erst nach erneutem Ausführen des Setups.
  Einträge sind davon nicht betroffen. Schritt für Schritt: „Wenn ein Update abbricht“ in UPDATE-UND-SICHERUNG.md.
- **Noch nicht auf echten Geräten geprüft:** Smart App Control unter Windows 11, Docker Desktop unter Windows und
  ARM-Hardware (nur emuliert). Rückmeldungen dazu helfen besonders.

## [0.7.0-beta.2] – 2026-12-18

Neu:
- **Vollständige Sicherung als eine Datei** (Einstellungen → Daten und Sicherung): Mitschriften, Bilder, Anhänge,
  Markierungen, Fragen, Merksätze, Wiederholungen, Versionen und Einstellungen. Sie passt auf jede Installation, auch
  von Docker in die Windows-App und zurück. Ohne Passwort und Anmeldungen, nicht verschlüsselt.
- **Wiederherstellen direkt in der App**, in vier Schritten: Quelle wählen (automatische Sicherung, Sicherung vor
  einem Update oder Sicherungsdatei), Prüfung ohne Änderung, Bestätigen mit Passwort, Ergebnis. Vorher wird der
  jetzige Stand gesichert. „Rückgängig machen“ geht auch später noch aus den Einstellungen.
- **Einstellungen auf einer Seite** mit fünf Bereichen und Sprungliste. Letzte erfolgreiche Sicherung, Fehler,
  unerreichbare Sicherungsziele und unvollständige Sicherungen sind deutlich zu sehen.
- **Spielwiese:** Vorschaubreiten 320, 390, 768, 1280 und 1440 px, eigene Breite und ein Ziehgriff (Maus, Touch,
  Pfeiltasten). Media-Queries greifen bei genau der eingestellten Breite.

Verbessert:
- **Ruhiges Layout:** Speicherstatus, Datum und Knöpfe springen nicht mehr, wenn sich ein Text ändert. Geprüft von
  320 bis 1920 px, bei 200 % und 400 % Zoom, hell und dunkel.
- **Docker:** Jede Image-Datei bringt das Tag `lernpilot:beta` mit, ein Update ist damit eine Zeile. Neue Anleitung
  für Docker Desktop mit nur einem Befehl.
- **Lizenzen und Quellcode:** Zu jedem Release gehören die Lizenztexte und der Quellcode der enthaltenen
  Open-Source-Pakete (`…-docker-quellen.tar`, `…-mpl-quellen.tar`). Zum Installieren braucht man sie nicht.

Update von 0.7.0-beta.1:
- **Windows:** `LernPilot-Setup-0.7.0-beta.2.exe` starten und durchklicken. Daten, Passwort und Einstellungen
  bleiben, vorher wird automatisch gesichert.
- **Docker:** Einmalig auch die neue `docker-compose.yml` laden und die alte ersetzen (die alte startet sonst weiter
  beta.1). Hast du die alte angepasst, ändere nur die Zeile `image:` auf `${LERNPILOT_IMAGE:-lernpilot:beta}`. Eine
  Zeile `LERNPILOT_IMAGE=lernpilot:0.7.0-beta.1` in `.env` löschen. Dann
  `docker load -i lernpilot-0.7.0-beta.2-amd64.tar` (ARM: `-arm64.tar`) und `docker compose up -d`.
- Danach offene LernPilot-Fenster im Browser einmal neu laden.

## [0.7.0-beta.1] – 2026-12-18

Erste geschlossene Beta.

- Windows-App mit Setup (ohne Adminrechte) und Docker-Image für AMD64 und ARM64, gleicher Funktionsumfang.
- Ein Tag pro Unterrichtstag: Text, Screenshots mit Strg+V, Code mit Hervorhebung, Tabellen, Fragen, Merksätze,
  Themen mit `#`, Suche mit Strg+K, Lernkarten aus Fragen und Merksätzen.
- Automatisch speichern, auch ohne Verbindung. Sicherung stündlich, vor jedem Update und auf Wunsch auf ein zweites
  Ziel (USB, NAS). Wiederherstellen aus dem Infobereich (Windows) bzw. per Befehl (Docker).
- Export als PDF (Druckansicht) und als ZIP mit Markdown und Bildern.
- Bekannt: Das Windows-Setup ist nicht signiert. Bei eingeschalteter Intelligenter App-Steuerung bitte die
  Docker-Variante nehmen (siehe EINSCHRAENKUNGEN.md).
