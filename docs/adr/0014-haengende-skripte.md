# ADR 0014: Hängende Skripte der Live-Vorschau wirklich beenden

Stand 25.12.2026, für 0.7.0-beta.6. Ergänzt ADR 0006.

## Problem
Ein Skript ohne Schleife (etwa ein festgefahrener regulärer Ausdruck) lief nach „Angehalten“ im Browser weiter. Der nächste Lauf startete
nicht, und ein zweiter Tab meldete fälschlich „Ohne Verbindung“.

**Ursache:** Edge und Chrome führen alle Sandbox-Rahmen der App in einem Prozess aus, auch die anderer Tabs. Der Browser beendet ihn, sobald
kein Rahmen ihn mehr braucht. Tagstep hielt ihn mit den Vorschauen ohne JavaScript und dem Vorlade-Rahmen selbst am Leben.

## Entscheidung
Die Isolierung bleibt, wie sie ist (`sandbox=""` ohne Skripte, `allow-scripts allow-forms` für Läufe, Policy unverändert).
`web/src/playground/sandboxProcess.ts` räumt stattdessen den Prozess:

1. Nach einem Hänger verlassen alle Sandbox-Rahmen die Seite, über einen `BroadcastChannel` auch die der anderen Tabs.
2. Ein geladener Rahmen geht über eine leere Seite (`about:blank`) und wird erst dann entfernt. Sofort entfernt hält er den Prozess weitere
   10 s fest (gemessen). Ein nie geladener wird sofort entfernt, er wartet nur auf den blockierten Prozess.
3. Ein unsichtbarer Rahmen prüft, ob der Browser wieder antwortet, zuerst nach 0,3 s, dann mit je 1,5 s Pause, höchstens zehnmal. Danach
   kommen die Vorschauen zurück, und ein wartender Lauf startet von selbst.
4. Nach „Stopp“ prüft derselbe Rahmen, ob das Skript hängt.
5. „Ohne Verbindung“ erscheint nur, wenn der Browser statt der Seite für das Ausführen seine Fehlerseite geladen hat.

Ein Lauf, der schon begonnen hat, wird nie von selbst neu gestartet: Er könnte der Hänger sein.

## Verworfen
- **Vorschauen ohne JavaScript mit `allow-same-origin`** (erster Versuch): Sie liefen dann im Prozess der App. Gemessen mit aufwendigem HTML und
  CSS stand die App bis zu 11,6 s still, mit `sandbox=""` höchstens 64 ms.
- **`Document-Isolation-Policy`** für die Seite der Läufe: trennt nur über localhost und HTTPS, nicht über http im Heimnetz, und schaltet dem Code
  zusätzliche Fähigkeiten frei.

## Sicherheit
- Rahmen haben eine eigene, undurchsichtige Herkunft und erreichen den Kanal der App nicht. Käme doch eine Nachricht an, würden Vorschauen
  nur neu geladen.
- Der Prüfrahmen lädt dieselbe Seite wie ein Lauf und bekommt nie Code.

## Grenzen
- Erkannt wird ein Hänger weiter erst nach 3 bis 4 s.
- Ein Lauf in einem zweiten Tab steht mit still und wird dann ebenfalls angehalten.
- Trifft der Hänger einen Rahmen mitten im Laden, kann das Ende vermutlich ebenfalls rund 10 s dauern (1 von 20 Runden in Chrome).
- Ohne `moveBefore` (ältere Browser) werden Rahmen sofort entfernt, das Ende dauert dann rund 10 s länger.

## Nachtrag 26.12.2026: Schweigen ist nicht immer ein Hänger
Weil alle Vorschauen einen Prozess teilen, hält auch aufwendiges CSS daneben einen Lauf auf. Der Wächter gab dafür dem Skript die Schuld,
sogar bevor dessen Code abgeschickt war (neben 400 `:has()`-Regeln auf 6000 Elementen gemessen: 1 von 7 Läufen, mit zwei ausgelasteten Kernen 3 von 3).

- Vor dem Abschicken des Codes wartet die App bis zu 15 s, danach meldet sie einen beschäftigten Browser, keinen Hänger.
- Danach gelten 3 s ohne Lebenszeichen, zuzüglich der doppelten Zeit, die der Rahmen zum Starten brauchte, höchstens 15 s. Ohne schwere
  Vorschau bleibt es damit bei gut 3 s.
- Wird aufgeräumt, während ein Lauf noch auf seinen Code wartet, geht auch sein Rahmen aus der Seite. Er hielte den Prozess sonst am Leben.
- **Grenze:** Wird eine andere Vorschau erst während eines Laufs sehr aufwendig, kann er weiterhin zu Unrecht angehalten werden.
