# Lizenzhinweise

## Tagstep

Copyright © 2026 Orhan Eren

Tagstep ist freie Software: Du darfst sie unter den Bedingungen der GNU Affero General Public License, **ausschließlich
Version 3** (`AGPL-3.0-only`), nutzen, ändern und weitergeben. Sie wird ohne jede Gewährleistung bereitgestellt, auch ohne
die stillschweigende Gewährleistung der Marktgängigkeit oder der Eignung für einen bestimmten Zweck. Den vollständigen Text
enthält [LICENSE](LICENSE), im Programm steht er unter *Einstellungen → Über Tagstep*.

Kurz gesagt, ohne den Lizenztext zu ersetzen: Wer Tagstep weitergibt oder eine geänderte Fassung anderen über ein Netzwerk
zur Verfügung stellt, muss ihnen auch den Quellcode dieser Fassung unter derselben Lizenz anbieten. Wer Tagstep nur für sich
betreibt, muss nichts veröffentlichen.

Name und Bildmarke kennzeichnen dieses Projekt. Bitte gib einer geänderten Fassung, die du verbreitest, einen eigenen Namen
und ein eigenes Zeichen. Das ist eine Bitte und keine zusätzliche Lizenzbedingung: Deine Rechte aus der AGPL-3.0 hängen nicht
davon ab.

## Software anderer

Tagstep baut auf freien Paketen auf. Sie liegen nicht in diesem Repository: `npm ci` lädt sie in genau den Versionen aus
[package-lock.json](package-lock.json). Jedes Paket behält seine eigene Lizenz.

| Lizenz | Wofür | Passt zur AGPL-3.0, weil |
| --- | --- | --- |
| MIT | die meisten Pakete, darunter React, Fastify, CodeMirror, Vite und Vitest | freizügig, verlangt nur den Lizenzhinweis |
| ISC, BSD-3-Clause, BlueOak-1.0.0 | kleinere Hilfspakete, zum Teil im Server | freizügig, verlangt nur den Lizenzhinweis |
| MPL-2.0 | BlockNote (Editor), dazu als Werkzeuge axe-core und Lightning CSS | Abschnitt 3.3 der MPL nennt die AGPL-3.0 als zulässige zweite Lizenz; den Ausschluss nach Exhibit B trägt keines der Pakete |
| OFL-1.1 | die Schriften Atkinson Hyperlegible Next und Atkinson Hyperlegible Mono | Schriftdateien dürfen mit Software jeder Lizenz ausgeliefert werden und bleiben selbst unter der OFL |
| Apache-2.0 | nur Werkzeuge: TypeScript, Playwright und zwei Hilfspakete, dazu einzelne Teile im Formatierer Prettier | mit Version 3 verträglich; die Werkzeuge werden nicht mit ausgeliefert |
| MIT OR Apache-2.0 | nur Werkzeug: Biome | wird nicht mit ausgeliefert |
| 0BSD, (MIT OR CC0-1.0) | je ein kleines Hilfspaket | freizügig, ohne oder nur mit Lizenzhinweis |

„Werkzeuge“ laufen nur beim Entwickeln, Testen und Bauen. Sie sind in den fertigen Paketen nicht enthalten. Die Einschätzung
der Verträglichkeit folgt den Lizenztexten und den Angaben der Herausgeber. Sie ist keine Rechtsberatung.

**Vollständige Texte:** `npm run build` schreibt Namen, Versionen und Lizenztexte aller Pakete, die Tagstep weitergibt,
nach `dist/lizenzen.txt`. Im Programm steht die Datei unter *Einstellungen → Über Tagstep*.

**Farben im Code:** Die Regeln für die Syntaxhervorhebung und die Farbschemata stammen aus vielen Projekten. Shiki fasst sie
zusammen, nennt deren Urheber in seinen Paketen aber nicht. `dist/lizenzen.txt` führt sie deshalb einzeln auf, die Texte kommen
aus `tm-grammars` und `tm-themes`. Der Build bricht ab, wenn eine Regel keine Lizenzangabe hat oder unter einer noch nicht
geprüften Lizenz steht. Die Regel für GLSL hatte keine, Tagstep verwendet dafür eine eigene auf Grundlage der Regeln für C.

**Prettier** enthält Teile weiterer Projekte unter MIT, ISC, BSD-2-Clause, BSD-3-Clause, BlueOak-1.0.0 und Apache-2.0. Ihre
Hinweise stehen vollständig in `dist/lizenzen.txt`.

**BlockNote (MPL-2.0)** wird unverändert verwendet und bleibt unter der MPL. Zu jeder Veröffentlichung gehört ein Archiv mit
dem Quellcode genau dieser Version, zusätzlich nennt `dist/lizenzen.txt` die Adressen.

**Fertige Pakete** enthalten außerdem Node.js ([Lizenztext](tools/package/node-v24.24.0-LICENSE.txt)). Das Windows-Setup ist mit
Inno Setup erstellt, dessen Lizenz beiliegt. Die Docker-Images bauen auf Alpine Linux auf, dessen Teile unter eigenen
Lizenzen stehen, unter anderem GPL-2.0 und LGPL-2.1. Das sind eigenständige Programme neben Tagstep; ihre Lizenztexte und
Quellen liegen jeder Veröffentlichung bei.

## Bildmarke und Bilder

Die Bildmarke und die Grafiken im Kopf der README gehören zu Tagstep. Der Schriftzug ist aus Atkinson Hyperlegible Next
gesetzt (OFL-1.1). Die Wortmarke „byorri.“ steht für den Entwickler. Die Bilder unter `docs/bilder/` zeigen Tagstep mit
ausgedachten Beispieldaten (`e2e/bilder.mjs`).

Das GitHub-Zeichen am Link „Quellcode“ ist eine Marke der GitHub, Inc. Es steht dort unverändert und nur als Verweis auf das
Repository.
