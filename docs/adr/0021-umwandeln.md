# ADR 0021: Umwandeln von Text und Blöcken

Stand 28.12.2026, für 0.7.0-beta.10.

## Problem
Im Unterricht ist keine Zeit zum Ordnen: erst mitschreiben, später strukturieren. Umwandeln ging an mehreren Stellen, aber überall anders. Die
Werkzeugleiste nahm auch bei einem markierten Satz den ganzen Absatz und bei mehreren Blöcken nur einen, *Überschrift* und *Code* fügten immer
einen leeren Block ein, die Leiste am markierten Text kannte weder Markierungen noch Code. Dazu zwei Fehler: Diese Leiste verdeckte in der
ersten Zeile die Werkzeugleiste, und eine Markierung verlor ihre Quelle ohne Hinweis, sobald sie zu Text wurde.

## Entscheidung
1. **Eine Funktion hinter allen Wegen.** `web/src/editor/convertOps.ts` rechnet aus dem Dokument und dem Markierten einen Plan aus und braucht
   dafür keinen Editor. `convert.ts` führt ihn in einer Transaktion aus, also nimmt Strg+Z alles in einem Schritt zurück. Blockmenü,
   Werkzeugleiste, Leiste am markierten Text und Tasten rufen nur diese Funktion auf. Kein neuer Blocktyp, `DOC_FORMAT` bleibt 4.
2. **Umgewandelt wird, was markiert ist,** ohne Markierung der Block mit dem Cursor.
   - Ein Teil eines Absatzes, Listenpunkts oder Zitats wird ein eigener Block. Der erste Rest behält die Kennung, damit Bezüge weiter stimmen,
     Eingerücktes bleibt unter dem letzten Teil.
   - Überschriften, Markierungen und Code gelten immer als Ganzes.
   - Mehrere Blöcke werden einzeln umgewandelt. Leere Zeilen, Bilder, Tabellen, Vorschauen, Code und Spalten bleiben, wie sie sind.
   - Für das Ziel Codeblock kommen aufeinanderfolgende Zeilen in einen gemeinsamen Block, mit Leerzeilen und Einrückung. Fragen zu einer dieser
     Zeilen zeigen danach auf den Codeblock.
3. **Vor einem Verlust fragt Tagstep.** Der Dialog nennt, was der Zieltyp nicht aufnehmen kann: Termin, „geklärt“ und Bezug einer Frage, Farben
   und Ausrichtung des Blocks, Haken, Startzahl, Sprache des Codes, Formatierung im Code, Bewertungen beim Zusammenfassen von Karten. Abbrechen
   ändert nichts. Entfällt nichts, kommt auch keine Frage. Kein Verlust ist der Termin, den eine neue Frage von selbst bekommt.
4. **Eine Quelle bleibt als Text:** „(Quelle: Video 3.4)“ am Ende des Blocks. Unter Markierungen bleibt sie in ihrem Feld und sichtbar.
5. **Ein Wächter für die Wege von BlockNote.** Rücktaste am Blockanfang, „- “, „## “ und das Menü hinter „/“ wandeln ohne Tagstep um. Hat die
   Markierung eine Quelle, einen Termin, einen Status oder einen Bezug, hält `filterTransaction` diese Änderung an und führt sie über `convert()`
   aus. Entf vor so einer Markierung macht sie zuerst zu Text. Ein anderer Stand des ganzen Tags (anderes Gerät, Konflikt, frühere Version)
   ist keine Umwandlung und geht an ihm vorbei (`showVersion`), sonst bliebe der alte Text stehen und ginge als neuester an den Server.
6. **Termin, Status und Bezug einer Frage** bleiben gespeichert, wenn sie eine andere Markierung wird, gelten dort aber nicht. Wird sie wieder
   eine Frage, sind sie zurück; ein Termin, der inzwischen vorbei ist, wird der nächste Unterrichtstag (Änderung zu ADR 0004).
7. **Bewertungen bleiben,** solange es den Block gibt, auch wenn er gerade Text ist (`server/review.ts`). Vorher räumte die nächste Bewertung
   irgendeiner Karte sie weg.
8. **Die Leiste am markierten Text** ist weiter die von BlockNote, mit eigener Typauswahl (dieselben zehn Einträge). Die Unterkante der
   Werkzeugleiste gilt ihr als oberer Rand, dort weicht sie unter den Text aus. Dafür ist `@floating-ui/react` jetzt eine genannte Abhängigkeit;
   installiert war es über BlockNote schon.

## Tasten
Strg+Umschalt+1 bis 5 sind neu und folgen der Werkzeugleiste. 6 bis 9 (Listen) und Strg+Alt+0 bis 6 gab es schon, sie laufen jetzt über
dieselbe Funktion und wandeln alle markierten Blöcke um. **Strg+Alt steht nicht in der Hilfe:** Unter Windows ist das auf einer deutschen Tastatur
AltGr, Strg+Alt+2 schreibt „²“ und Strg+Alt+0 „}“. In der Hilfe stehen stattdessen „## “, „- “ und „1. “ am Zeilenanfang.

## Verworfen
- **Hinweis erst nach der Umwandlung:** Er kommt zu spät, wenn gleich weitergeschrieben wird.
- **Metadaten unsichtbar am Textblock aufheben:** Das bräuchte ein neues Dokumentformat, und niemand sähe, dass dort noch etwas hängt.
- **Umschalten beim zweiten Klick:** Ein Doppelklick aus Versehen würde alles wieder zurückdrehen.
- **Mehrere Absätze zu einem Merksatz zusammenfassen, Sätze aus einer Markierung herauslösen:** für später vorgemerkt.

## Grenzen
- Ein Codeblock, der zu Text wird, kann Themen erzeugen: `#box` gilt dann wie getippter Text als Thema. Die Hilfe sagt das.
- Wer einen Block löscht, löscht auch seine Quelle. Der Wächter gilt nur für Umwandlungen.

## Folgen
Geprüft in `tests/convertOps.test.ts`, `tests/review.test.ts` und im Browser (`e2e/run.mjs`, Schritte „Umwandeln …“ und „Schwebende Leiste“), dort auch
mit den Tastencodes einer deutschen Tastatur und in Handygrößen von 320 bis 844 px.
