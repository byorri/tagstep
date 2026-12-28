# ADR 0022: Raten des Passworts bremsen, ohne den Besitzer auszusperren

Stand 28.12.2026, für 0.7.0-beta.10. Ergänzt ADR 0017 und 0018.

## Problem
Bis 0.7.0-beta.8 zählte der Server falsche Passwörter je Absenderadresse: zehn, dann 15 Minuten Pause. Das hatte zwei Fehler.

- **Es ließ sich umgehen.** Ein Programm auf demselben PC, auch aus einem anderen Benutzerkonto, darf von jeder Adresse aus `127.0.0.0/8`
  senden und bekam für jede zehn neue Versuche. Gemessen: 300 Versuche in 12 Sekunden, keiner abgewiesen. Mit IPv6 oder mehreren Adressen im
  Heimnetz geht dasselbe von außen.
- **Es ließ sich gegen den Besitzer wenden.** Alle Konten an einem PC haben dieselbe Adresse, hinter Docker oder einem Reverse-Proxy haben sie
  alle Geräte. Zehn falsche Versuche, alle 15 Minuten wiederholt, sperrten auch ihn aus.

Dazu kommt die Last: Jeder Versuch rechnet rund 45 ms im einzigen Hauptthread des Servers. Solange nichts abgewiesen wird, wartet jede andere
Anfrage mit.

## Entscheidung
1. **Die Adresse zählt nicht.** Alle Geräte, die der Server nicht kennt, teilen sich einen Zähler: zehn falsche Versuche, dann nimmt er von
   ihnen 15 Minuten lang kein Passwort an, auch nicht das richtige.
2. **Ein bekanntes Gerät hat einen eigenen Zähler.** Bekannt ist, wer sich mit dem geltenden Passwort angemeldet hat. Dafür setzt der Server
   neben der Sitzung ein zweites Cookie (`lp_device`), das nach dem Abmelden bleibt. Es öffnet nichts und ersetzt kein Passwort. Wer rät,
   verbraucht also nie die Versuche des Besitzers.
3. **Das Cookie gilt nur für das Passwort, mit dem es entstand.** Es ist mit dem gespeicherten Hash unterschrieben. Nach einer Änderung sind
   alle alten wertlos, auch die von jemandem, der das frühere Passwort kannte. Nichts davon steht in der Datenbank, es gibt keine
   Datenumstellung, und der Rückweg auf eine ältere Version bleibt offen.
4. **Eine Sitzung allein führt immer zum selben Zähler.** Eine kopierte Sitzung kann sich keine weiteren holen. Hat sich ein Gerät ab- und
   wieder angemeldet, gehört sein älteres Cookie zu einem zweiten Zähler: Wer beides kopiert, hat 20 statt zehn Versuche in 15 Minuten, mehr
   nicht. Geräte, die vor dem Update angemeldet waren, bekommen das Cookie beim nächsten Öffnen.
5. **Eine Bremse für alle Wege.** Anmelden, Passwort ändern und Wiederherstellen fragen dieselbe Stelle (`server/passwordGuard.ts`).
   Dazwischen wartet nichts, gleichzeitige Anfragen kommen also nicht am Zähler vorbei.
6. **Der Anmeldecode ist der Ausweg am Rechner.** Ein neues Gerät, oder eines ohne Cookies, käme während eines andauernden Angriffs nicht
   hinein. Solange gesperrt ist, liegt deshalb `anmeldecode.txt` im Datenordner, den nur der Besitzer lesen kann. Code und Passwort zusammen
   gelten sofort, mit eigenem Zähler. In der Windows-App trägt ihn niemand ein: Der Starter öffnet sein Fenster wie bei der Ersteinrichtung
   über `einrichtung.html`. 15 Minuten nach dem letzten abgewiesenen Versuch verschwinden beide Dateien.
7. **Ohne Anmeldung nimmt der Server höchstens 16 KB je Anfrage an,** bisher 8 MB.

## Die Wege im Einzelnen
| Weg | Was gilt |
| --- | --- |
| Anmelden | Zähler des Geräts, sonst der gemeinsame; Anmeldecode möglich |
| Passwort ändern, Wiederherstellen, Rückgängig machen | nur mit Sitzung, Zähler des Geräts oder der Sitzung. Fremde können ihn nicht füllen. |
| Erste Einrichtung | Einrichtungscode mit 60 Bit, ohne Wartezeit (ADR 0017) |
| Zurücksetzen am Rechner | prüft kein Passwort, Nachweis ist der Schreibzugriff (ADR 0018). Das neue Passwort beginnt mit leeren Zählern. |
| Fenster dafür in der Windows-App | höchstens zehn Aufrufe in 15 Minuten zusammen. Das Symbol im Infobereich geht immer. |

## Verworfen
- **Adressen zusammenfassen** (127.0.0.0/8 als ein Absender, IPv6 je Netz): schließt den einen Weg, nicht den über mehrere Geräte, und lässt den
  Besitzer weiter aussperren.
- **Wartezeit, die mit jedem Versuch wächst, oder eine Pause vor der Antwort:** hält bei einem gemeinsamen Zähler auch den Besitzer auf und
  belegt Verbindungen.
- **Bibliothek zur Begrenzung (`@fastify/rate-limit`):** zählt von sich aus je Adresse, das ist die Ursache des Fehlers. Die eigene Bremse
  braucht keine weitere Abhängigkeit.
- **Cookies der Geräte in der Datenbank:** mehr Zustand und eine Datenumstellung, ohne Gewinn.
- **CAPTCHA, E-Mail, zweiter Faktor:** externe Dienste oder weitere Geheimnisse.

## Was bleibt
- Unbekannte haben zusammen höchstens 960 Versuche am Tag. Ein gutes Passwort ist damit nicht zu erraten, ein sehr häufiges wie `12345678` schon.
- Rät jemand ohne Pause, braucht ein neues Gerät so lange den Anmeldecode. Bekannte Geräte merken davon nichts.
- Eine Flut von Anfragen kostet weiter Zeit, auch wenn jede abgewiesen wird. Auf einem kleinen Windows-PC mit zwei Kernen dauert das Öffnen
  eines Tages sonst 2 ms, bei 50 Verbindungen ohne Pause 38 ms (vorher fast 2 Sekunden), bei 200 Verbindungen 225 ms. Alle Messwerte stehen
  in [CODEQL.md](../CODEQL.md). Eine Überlastung der Leitung oder des Rechners verhindert Tagstep nicht. Es ist nicht dafür gebaut, ohne
  Schutz davor im Internet zu stehen.
- Der Zähler steht im Arbeitsspeicher. Ein Neustart des Servers leert ihn, auslösen kann den nur, wer den Rechner bedient oder angemeldet ist.

## Folgen
- Geprüft in `tests/password-guard.test.ts` (wechselnde Adressen, gleichzeitige Anfragen über echte Verbindungen, Besitzer während eines
  Angriffs, gefälschte und alte Cookies), im Browser (`e2e/run.mjs`), im Container (`docker/test-docker.sh`), mit dem fertigen Setup
  (`tools/package/sandbox/test-install.ps1`) und aus einem zweiten Windows-Konto (`tests/windows/windows-app.ps1`).
