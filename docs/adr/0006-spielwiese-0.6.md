# ADR 0006: Code-Spielwiese, Live-Vorschau und Code-Editor (0.6)

Status: angenommen, 16.12.2026 (umgesetzt in 0.6.0). Auftrag nach 0.5.0: Codebeispiele aus den Mitschriften ausprobieren, ohne zwischen LernPilot, VS Code und Browser zu wechseln. Dazu bessere Code-Funktionen und ein Sicherheitskonzept für die Ausführung.

## Kontext

- Codeblöcke sind BlockNote-Codeblöcke: Shiki färbt die Syntax. Es gibt Emmet per Tab, Einrückung bei Enter, Formatieren auf Knopfdruck (Prettier, wird erst bei Bedarf geladen) und Einfügen aus VS Code mit Sprache. Sie sind schnell und kompakt, haben aber keine Zeilennummern und schließen keine Klammern.
- ADR 0004 hat CodeMirror im Codeblock selbst abgelehnt: zwei Undo-Verläufe, eigene Auswahl, Export und Suche müssten angepasst werden.
- Seit 0.5 gibt es Spalten. Code kann links stehen und etwas anderes rechts daneben.
- Die App-CSP erlaubt nur eigene Skripte (`script-src 'self'`). Ein `srcdoc`-iframe erbt sie, Inline-Skripte liefen darin also gar nicht.

## Entscheidungen

### 1. Zwei Stufen: Codeblock zum Mitschreiben, Spielwiese zum Ausprobieren

- **Codeblock** (wie bisher, BlockNote): bleibt das schnelle Mittel zum Mitschreiben. Neu sind automatisch geschlossene Klammern und Anführungszeichen, Strg+# oder Strg+/ für Kommentare, Umschalt+Alt+F zum Formatieren und „Ausprobieren“ als Aktion am Block. Er bekommt keine Zeilennummern und keine Editor-Leisten: Die Mitschrift bleibt kompakt.
- **Live-Vorschau** (neuer Block `codePreview`, ohne eigenen Text): zeigt das Ergebnis von HTML, CSS und JavaScript aus den Codeblöcken ihres Abschnitts. In Spalten steht sie neben dem Code. Wird CSS links geändert, ändert sich die Vorschau rechts beim Tippen. Nachtrag 25.12.2026: Neben „Ausprobieren“ steht am Block die Aktion „Vorschau“ (unter dem Code oder daneben). Je Abschnitt legt sie nur eine Vorschau an; eine vorhandene wird angesprungen und nur auf ausdrückliche Wahl verschoben. Die drei Bereiche bleiben getrennt.
- **Spielwiese** (Vollbild über dem Tag, mit CodeMirror 6): HTML, CSS und JavaScript des Abschnitts in Tabs, mit Zeilennummern, Vorschau, Konsole, Gerätebreiten und Anordnung nebeneinander oder untereinander. Sie arbeitet an einer Kopie. Erst „In die Mitschrift übernehmen“ schreibt zurück, und zwar in einem Undo-Schritt.

**Abschnitt** heißt: alle Blöcke zwischen der vorigen und der nächsten Überschrift, in Lesereihenfolge, Spalten eingeschlossen. Wer zwei Beispiele trennen will, setzt eine Überschrift dazwischen. Die Vorschau nennt, welche Blöcke sie zeigt.

Verworfen:
- **CodeMirror in jedem Codeblock:** siehe ADR 0004. Dazu käme der Ladeaufwand für jeden Tag.
- **Spielwiese als eigene Seite:** Das Übernehmen müsste dann über den Server gehen statt über den Editor. Damit gingen der Undo-Schritt und die Konfliktbehandlung offener Entwürfe verloren.
- **Spielwiese als großer Block im Dokument:** schwer zu bedienen auf dem iPhone, und sie würde den Tag aufblähen.

### 2. Editor-Bibliothek: CodeMirror 6

Geprüft wurden CodeMirror 6, Monaco und die Erweiterung des vorhandenen Codeblocks.

| | CodeMirror 6 | Monaco | nur Codeblock |
| --- | --- | --- | --- |
| Lizenz | MIT | MIT | – |
| Größe | etwa 300 kB für drei Sprachen, wird erst beim Öffnen geladen | mehrere MB, Web Worker | 0 |
| Touch und iPhone | unterstützt | offiziell nicht | ja |
| Barrierefreiheit | Screenreader-Unterstützung, Esc und dann Tab verlässt den Editor | gut | wie BlockNote |
| Integration | einzelne Module, Design über CSS-Variablen | eigene Welt, schwer an unser Design anzupassen | vorhanden |

Gewählt wurde CodeMirror 6 (`@codemirror/*`, `@lezer/*`, MIT). Monaco ist für ein Lerntagebuch auf dem iPhone zu schwer.

Die Pakete stehen in `devDependencies` wie alle Web-Pakete (Vite bündelt sie). Sie kommen in einen eigenen Teil des Bundles und werden erst beim ersten Öffnen der Spielwiese geladen. Der Service Worker legt sie dann für den Offline-Betrieb ab.

**Bewusst ohne:**
- Autovervollständigung (auch keine regelbasierte), damit der Code selbst geschrieben wird
- KI jeder Art
- Lint-Hinweise beim Tippen

**Emmet** nutzt dieselbe Funktion wie im Codeblock (`tabEdit` aus `codeKeys.ts`), so verhält sich Tab an beiden Stellen gleich. Formatieren nutzt `formatCode` (Prettier). CSS ohne Selektor, etwa `color: red; margin: 0`, formatiert Prettier schon heute (geprüft). Unfertiger JavaScript-Code bleibt unverändert und bekommt einen Hinweis.

### 3. Sicherheit: zwei getrennte Ausführungsarten, beide im Sandbox-iframe

**Ohne JavaScript** (Vorgabe, auch beim Öffnen eines Tages):
- `<iframe sandbox="" srcdoc>`: Der Browser führt darin kein Skript aus, auch keine `onclick`-Attribute und kein `<meta http-equiv="refresh">`.
- Eine zusätzliche Meta-CSP lässt nur Inline-Styles und Bilder als `data:`/`blob:` zu. Externe Bilder, Schriften und Stylesheets bleiben aus.

**Mit JavaScript** (nur nach „Ausführen“ oder Strg+Enter):
- `<iframe sandbox="allow-scripts allow-forms" src="/sandbox.html">`. Ohne `allow-same-origin` hat der Rahmen einen undurchsichtigen Ursprung: kein Zugriff auf Cookies, localStorage, IndexedDB, den Service Worker oder das DOM der App.
- Ohne `allow-top-navigation`, `allow-popups` und `allow-modals` kann er die App nicht wegnavigieren, keine Fenster öffnen und keine blockierenden Dialoge zeigen. `alert`, `confirm` und `prompt` erscheinen in der Konsole.
- `/sandbox.html` liefert der Server mit eigener CSP:
  - `default-src 'none'`, also kein `fetch`, kein XHR, kein WebSocket, keine externen Bilder und Skripte
  - Inline-Skripte und -Styles erlaubt
  - `form-action 'none'`: Formulare lösen ihr `submit`-Ereignis aus, werden aber nicht abgeschickt
  - `frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`
  - `require-trusted-types-for 'script'; trusted-types default` (Nachtrag nach dem Codex-Review, siehe unten)
- Die Seite empfängt den Code per `postMessage`, nur vom Elternfenster und nur einmal, und schreibt ihn mit `document.open/write`.

**WebRTC und verschachtelte Rahmen** (Nachtrag nach dem Codex-Review):
- Die CSP deckt WebRTC nicht ab. In Edge 159 gingen STUN-Pakete per UDP hinaus, die Direktive `webrtc` kennt Edge nicht. Der Shim entfernt deshalb `RTCPeerConnection` im Rahmen.
- Ein verschachtelter Rahmen ist ein eigenes Fenster, das WebRTC wieder hat. Es hat einen eigenen, fremden Ursprung (gemessen: `SecurityError`), der Lauf kommt also nicht hinein. Eigenen Code führt er nur über `srcdoc` aus; `src` sperrt die CSP.
- Das Beobachten des DOM reicht dafür nicht. Codex fand in drei Runden immer neue Wege (Shadow-Roots, Klonen, `document.write` in Stücken), alle in Edge bestätigt. Deshalb verlangt die CSP Trusted Types (`trusted-types default lp-boot`):
  - Jeder HTML-String und jedes `srcdoc` des Lerncodes geht durch die Standard-Policy. `srcdoc` bleibt leer.
  - `document.write` aus dem Lerncode nimmt nur Text ohne `<`. Sonst ließe sich ein Attributname über mehrere Aufrufe zusammensetzen.
  - HTML, das `srcdoc` nennt, wird abgelehnt. Code, der das Wort enthält, startet gar nicht; die Vorschau sagt warum. Ein Attribut von einem Wort in einem Skript zu unterscheiden, bräuchte einen HTML-Parser.
  - Das Dokument der App schreibt eine zweite Policy `lp-boot`, die nur das Skript von `sandbox.html` hat. Die Standard-Policy ist vor dem Lerncode versteckt. Sonst könnte er mit ihr fertiges TrustedHTML erzeugen, das die Prüfung bei anderen Senken überspringt (Codex Runde 4, in Edge bestätigt).
  - Die Policy nutzt nur Funktionen, die sie beim Start festhält. Der Lerncode läuft im selben Fenster und könnte `String`- oder `RegExp`-Methoden ersetzen (Codex Runde 4).
  - Geprüft auf 25 Wegen, darunter `javascript:`-Adressen, `object` und `embed` mit `data:`, selbst erzeugtes TrustedHTML und ersetzte Methoden. Die Policy hält sie auch ohne den Rahmen-Beobachter; ohne Trusted Types scheitert der Test.
- **Wo das fehlt, bleibt JavaScript aus** (Vorgabe vom 17.12.):
  - Der Browser kennt kein Trusted Types (ältere Safari- und Firefox-Versionen), oder der Rahmen meldet, dass die Policy nicht greift (ein `srcdoc` bleibt nicht leer).
  - Der Rahmen läuft im selben Prozess wie die App. Dann würde ein hängendes Skript die Mitschrift blockieren. Prüfung einmal pro Seite: Der Rahmen arbeitet 500 ms durch und meldet Anfang und Ende auf der gemeinsamen Uhr (`timeOrigin + now`). Ein Timer der App muss in diese Spanne fallen. Gemessen in Edge: mit eigener Prozessisolierung fällt er hinein, mit `--disable-site-isolation-trials` und abgeschalteter Isolierung von Sandbox-Rahmen nicht. Nur ein Erfolg wird gemerkt; ein Fehlschlag oder ein unklares Ergebnis wird beim nächsten Lauf wiederholt.
    - Nachtrag 0.7.0-beta.6: Gemessen wird jetzt, wie lange die App während der 500 ms Arbeit des Rahmens am Stück stillstand. In einem gemeinsamen Prozess sind es zwangsläufig die vollen 500 ms, ab 450 ms bleibt JavaScript aus. Vorher zählte auch, wann der Rahmen antwortet. Aufwendiges CSS in einer anderen Vorschau verzögert diese Antwort, dann hieß es fälschlich „im selben Prozess wie Tagstep“.
  - Die Vorschau zeigt dann HTML und CSS weiter, ohne Skripte, mit einem Hinweis. Die Mitschrift ist davon nicht betroffen (E2E für alle drei Fälle).
- Geprüft ist nur Edge 159. Firefox und Safari (iPhone) sind nicht geprüft. In Safari ohne Trusted Types bleibt JavaScript aus.
- Die App nimmt nur Nachrichten an, deren `source` der eigene Rahmen ist. Sie zeigt sie als Text (nie als HTML) und begrenzt Anzahl und Länge.

**Endlosschleifen:**
- Vor dem Ausführen bekommt jede Schleife (`for`, `while`, `do`, auch in `<script>` im HTML) eine Zeitprüfung. Die Stellen findet der Lezer-Parser von CodeMirror.
- Läuft eine Schleife länger als 1 s am Stück, bricht sie mit einer Meldung samt Zeile ab. Zeilennummern bleiben gleich, weil nichts umbrochen wird.
- Zusätzlich sendet der Rahmen einen Herzschlag. Bleibt er 3 s aus, ersetzt die App den Rahmen und meldet „angehalten“. Das wirkt dort, wo der Browser den Sandbox-Rahmen in einem eigenen Prozess ausführt: In Edge ist das so, gemessen. Die App lief während einer 3-Sekunden-Schleife im Rahmen weiter.
  - Nachtrag: Das Skript selbst endet damit nicht. Sein Prozess rechnet weiter, bis die Seite neu lädt oder der Tab schließt (gemessen am 25.12.2026 mit Edge 159). Berichtigung vom selben Tag: Edge und Chrome beenden ihn, sobald kein Rahmen ihn mehr braucht. Seit 0.7.0-beta.6 sorgt die App dafür (ADR 0014).

**Gespeicherter und importierter Code:**
- Code ist in der Mitschrift nur Text in einem Codeblock.
- Beim Öffnen eines Tages, beim Wiederherstellen einer Version, im Druck und in der Spielwiese läuft JavaScript nie von selbst. „Ausführen“ gilt für die Vorschau, bis der Tag verlassen oder „Stopp“ gedrückt wird. Das bleibt so, wenn später Mitschriften importiert werden.
- Der Server führt Code nie aus und bekommt keinen neuen Endpunkt außer der statischen `/sandbox.html`.

### 4. Datenformat 4

- Der Block `codePreview` (Eigenschaft `height`, kein Text) ist neu. 0.5 würde ihn beim Speichern verwerfen, deshalb steigt `DOC_FORMAT` auf 4. Ein offener 0.5-Tab bekommt „Bitte neu laden“ (Status 426) und kann nichts überschreiben.
- Schema bleibt 2, also keine Datenbankmigration.
- Rückweg: `npm run rueckweg-0.5` schreibt einen neuen Datenordner ohne Vorschau-Blöcke, auch in den Versionen. Der Code steht weiter in den Codeblöcken, nichts geht verloren außer dem Platz der Vorschau.

### 5. Export, Druck, Suche, Fragen

- **Druck und PDF:** Die Vorschau erscheint als Bild des Ergebnisses ohne JavaScript, gezeichnet aus demselben Abschnitt.
- **Markdown:** eine Zeile „Live-Vorschau des Codes oben“, der Code selbst steht schon als Codeblock darin.
- **Suche und Themen:** Die Vorschau hat keinen Text, im Index ändert sich nichts.
- **Fragen:** Eine Frage kann wie zu jedem Block zur Vorschau gestellt werden.
- **Service Worker:** `lp-shell-v6`. Navigationen in iframes landen nicht unter dem Schlüssel der App-Seite. Sonst könnte die Seite eines Rahmens offline die App ersetzen.
  - Der Worker markiert einen vollständigen Cache (`/lp-shell-complete`) und füllt ihn neu, wenn die Markierung fehlt. Grund, gefunden bei der Update-Probe: Der 0.5-Worker löscht bei jeder Navigation, die er noch beantwortet, alle fremden Shell-Caches, auch `v6` während des Updates. Gelöscht werden jetzt nur ältere Caches, nie ein neuerer.
  - **Sandbox offline:** Der Browser schickt die Navigation eines undurchsichtigen (sandboxed) Rahmens nicht durch den Service Worker. `/sandbox.html` liegt deshalb im HTTP-Cache des Browsers. Die App fragt `/sandbox.html?v=<Hash des Inhalts>` an, der Server liefert es `immutable`. Damit es auch vor dem ersten Lauf offline bereitsteht, lädt die App es im Leerlauf einmal in einem versteckten Rahmen. Ein `fetch()` reicht nicht: Der Browser hält die Seite eines Rahmens in einem eigenen Cache-Bereich.
  - Antwortet die Seite eines Laufs nie (offline und nicht im Cache), zeigt der Rahmen einen Hinweis statt „angehalten“.

## Folgen

- Der Haupt-Bundle wächst kaum. CodeMirror, Lezer und Prettier kommen erst bei Bedarf.
- Neue Bruchstellen bei Updates:
  - Messaging und CSP von `/sandbox.html`
  - der Lezer-Knotenname für Schleifen
  - BlockNotes Darstellung eigener React-Blöcke
- E2E- und Sicherheitstests prüfen sie im echten Edge.
- Safari auf dem iPhone kann den Rahmen im selben Prozess ausführen. Dort schützt nur die Schleifenprüfung: Code, der ohne Schleife blockiert, etwa eine riesige Rekursion, endet erst mit dem Stack-Überlauf.
