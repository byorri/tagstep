# ADR 0020: Links aus der Windows-App im Standardbrowser

Stand 27.12.2026, für 0.7.0-beta.10.

## Problem
Das Fenster der Windows-App ist ein App-Fenster von Edge mit eigenem Profil (ADR 0007). Ein Link zu einer fremden Seite öffnet sich deshalb
ebenfalls in Edge, auch wenn in Windows ein anderer Browser festgelegt ist, und dort fehlen die eigenen Anmeldungen und Lesezeichen.

## Entscheidung
1. **Die Seite fängt Klicks auf fremde Adressen ab** (`web/src/lib/externalLinks.ts`), aber nur im Fenster der Windows-App und nur am PC selbst.
   Fremd ist jede `http`- und `https`-Adresse außerhalb von Tagstep. Eigene Seiten, die Lizenztexte, Downloads und E-Mail-Links behandelt
   der Browser wie bisher. Dasselbe gilt für `window.open`, womit der Editor und seine Leiste am Link öffnen.
2. **Der Server prüft und reicht weiter** (`POST /api/links/open`): nur für eine Anmeldung direkt an diesem PC, nur Webadressen, nur in der
   Schreibweise, in der ein Browser sie sendet, also ohne Leerzeichen und Anführungszeichen. Ohne Anmeldung gilt es allein für den einen
   Link der Anmeldeseite, zehnmal in 15 Minuten.
3. **Der Starter öffnet** (`LERNPILOT_LINK <Adresse>`), nach einer eigenen Prüfung, über Windows. Einen Browser nennt Tagstep nirgends, es
   gilt immer der in Windows festgelegte. Der Server kann das nicht selbst: Seine Prozesse enden mit ihm (Job-Objekt), auch der Browser.
4. **Kein Link kommt ins Protokoll.** Es geht mit Fehlerberichten auf den Weg, und was jemand liest, gehört nicht hinein.
5. **Klappt die Weitergabe nicht,** öffnet sich der Link wie bisher in Edge.
6. **Ob der Browser nach vorn kommt, entscheidet Windows.** Der Starter öffnet den Link auf dem gewöhnlichen Weg und erzwingt nichts. Lässt
   Windows den Wechsel nicht zu, liegt der Browser hinter dem Tagstep-Fenster und blinkt in der Taskleiste.

## Verworfen
- **Den Standardbrowser als App-Fenster nehmen:** Nicht jeder kann das (Firefox), und Offline-Entwürfe liegen im Profil des Fensters.
- **Ein eigener Linktyp wie `tagstep-link:`:** Damit riefe Edge, also das Programm im Vordergrund, den Starter selbst auf, und der Browser
  dürfte nach vorn kommen (nicht erprobt). Edge fragt aber bei jedem Link nach, bis man es dauerhaft erlaubt, und jede Webseite könnte
  den Linktyp aufrufen.
- **Den Wechsel erzwingen,** etwa mit einer leeren Mauseingabe des Starters davor: Es ging im Versuch, umgeht aber den Schutz von Windows
  gegen Fenster, die sich vordrängen.

## Grenzen
- Der Klick geht an Edge, geöffnet wird vom Starter im Hintergrund. In diesem Fall sichert Windows nicht zu, dass der Browser nach vorn
  kommt ([SetForegroundWindow](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setforegroundwindow)). Auf Windows 11 kam
  Chrome in einem Lauf sofort nach vorn, in einem anderen mit demselben Starter blieb es dahinter.
- *Link in neuem Fenster öffnen* aus dem Kontextmenü gehört zu Edge und bleibt dort.
- Im Browser, auf anderen Geräten, in Docker und beim Start aus dem Quellcode ändert sich nichts. Dort öffnet der Browser, den man benutzt.

## Folgen
Geprüft in `tests/links.test.ts`, im Browser mit einem echten App-Fenster (`e2e/run.mjs`) und auf einem Windows-Desktop
(`tests/windows/windows-app.ps1`), wo eine Seite des Skripts nachsieht, welcher Browser sie abruft.
