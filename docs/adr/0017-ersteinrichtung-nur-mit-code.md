# ADR 0017: Schutz vor anderen Konten auf demselben PC

Stand 27.12.2026. Ergänzt ADR 0007 und 0008.

## Problem
Solange kein Passwort festgelegt war, durfte es jeder festlegen, dessen Anfrage über localhost kam. Auf einem PC mit mehreren Konten
gilt das für jedes angemeldete Konto, und eine einfache Portweiterleitung lässt auch eine Anfrage aus dem Netz so aussehen. Wer schneller
war, sperrte den Besitzer aus. Spielte dieser danach eine Sicherung ein, war sie für das fremde Konto lesbar, denn eine Wiederherstellung
lässt Passwort und Anmeldungen, wie sie sind (ADR 0010).

## Entscheidung
Das erste Passwort braucht in jeder Betriebsart den Einrichtungscode, den es für Docker schon gab. Der Server erzeugt ihn bei jedem Start
ohne Passwort neu und legt ihn in den Datenordner, den nur der Besitzer lesen kann. Berechtigt ist also, wer die Daten ohnehin lesen darf.

- **Windows-App:** Niemand tippt den Code ab. Der Server legt daneben `einrichtung.html` an, der Starter öffnet diese Seite, und sie leitet
  mit dem Code hinter dem `#` weiter. Dieser Teil der Adresse geht nicht an den Server und steht in keinem Protokoll.
- **Installation aus dem Quellcode und Docker:** Der Code steht in der Ausgabe des Servers.
- Nach der Einrichtung löscht der Server beide Dateien.
- Falsche Codes führen zu keiner Wartezeit. Gezählt würde nach Adresse, und die ist für alle Konten am PC dieselbe: Zehn falsche Codes
  eines fremden Kontos hätten den Besitzer ausgesperrt. Mit 60 Bit lässt sich der Code auch ohne Wartezeit nicht erraten.
- `isLocalDirect` bleibt für Updates und Sicherungsziele, dort zusätzlich zur Anmeldung.

## Die zweite Adresse von localhost
`localhost` steht für `127.0.0.1` und für `::1`. Tagstep belegte nur die erste. In der Windows-Sandbox konnte ein anderes Konto denselben
Port auf `::1` belegen. Eine Anfrage des Besitzers an `localhost` kam samt Anmeldung dort an, und das fremde Konto las damit alle Einträge.
Eine nachgeahmte Seite könnte dort auch den Einrichtungscode hinter dem `#` auslesen.

- Der Server belegt deshalb beide Adressen und beantwortet sie gleich. Ist eine davon vergeben, nimmt die Windows-App den nächsten freien
  Port von 8460 bis 8499. Ist keiner ganz frei, startet Tagstep nicht und nennt den Grund. Eine Installation aus dem Quellcode hat einen
  festen Port und startet dann ebenfalls nicht.
- Das Fenster öffnet nur der Starter, der den Server selbst gestartet hat, und nur, solange dieser läuft. Ein zweiter Aufruf von Tagstep
  gibt ihm Bescheid. Vorher las er den Port aus `config.json` und hielt jeden Server für den eigenen, der dort antwortete.
- Beim Beenden, Wiederherstellen und Aktualisieren schließt der Starter erst das Fenster und dann den Server. Sonst fragt die offene Seite
  weiter bei einer Adresse nach, die schon ein anderes Konto belegen kann. Bricht der Server ab, schließt der Starter das Fenster
  ebenfalls. Nur wenn darin Text steht, der weder gesendet noch auf dem Gerät gesichert ist, fragt es vorher nach.
- Auf einem PC ohne IPv6 gibt es die zweite Adresse nicht, dort bleibt es bei der ersten.

Grenzen:
- Ein Cookie gilt für alle Ports von `localhost`. Wer Tagstep in einem gewöhnlichen Browser öffnet, erreicht über einen offenen Tab oder
  ein Lesezeichen möglicherweise ein fremdes Programm, solange Tagstep nicht läuft.
- Bei Docker belegt nicht Tagstep den Port am Server, sondern Docker, voreingestellt nur auf `127.0.0.1`. Haben dort mehrere Personen ein
  Konto, führt nur `http://127.0.0.1:8430` oder ein Reverse-Proxy mit HTTPS sicher zu Tagstep.
- Eine Anmeldung, die vor dem Update abgefangen wurde, gilt weiter. Ein neues Passwort meldet alle Geräte ab.

## Verworfen
- **Code direkt in der Adresse, die der Starter öffnet:** Er stünde in der Befehlszeile von Edge. Im Test konnte ein anderes Konto sie lesen.
- **Konto der Gegenstelle über die Verbindung ermitteln:** nur unter Windows, viel Code, und eine Weiterleitung unter dem eigenen Konto
  sähe weiter lokal aus.
- **Nur ein Hinweis in der Anleitung:** behebt die Ursache nicht.
- **Das App-Fenster mit `127.0.0.1` statt `localhost` öffnen:** Für den Browser ist das eine andere Seite. Entwürfe, die noch nicht gesendet
  sind, lägen unter der alten Adresse.

## Folgen
- Bereits eingerichtete Installationen merken nichts davon.
- Ein anderes Konto auf demselben PC erreicht weiterhin die Anmeldeseite. Dort schützen das Passwort und die Bremse gegen das Raten (ADR 0022).
