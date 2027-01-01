# ADR 0023: Pakete auf GitHub bauen und prüfen

- Status: **nicht in Kraft**, ersetzt durch [ADR 0024](0024-freigabe-und-release-automatisch.md): Unsignierte
  Pakete dürfen nicht als öffentlich herunterladbare Artefakte liegen. Die Werkzeuge aus diesem Entwurf werden weiter benutzt.

Stand 29.12.2026.

## Problem
Die Pakete bis 0.7.0-beta.8 entstanden auf dem PC des Herausgebers, die von 0.7.0-beta.10 auf Wegwerf-Rechnern von GitHub, aber ohne
öffentliches Protokoll. Wer sie prüfen will, muss dem Herausgeber glauben, dass sie aus dem genannten Commit stammen. Der lag außerdem neben
`main`. Und auf dem eigenen PC belastet jeder Bau samt Installationstest einen Rechner, auf dem Tagstep auch benutzt wird.

## Entscheidung
1. **Ein Ablauf im öffentlichen Repository** (`.github/workflows/pakete.yml`) baut das Windows-Setup, die Docker-Archive und die
   Quellenarchive auf Wegwerf-Rechnern von GitHub. Er wird von Hand gestartet und läuft nur für `main`. Ist die Version schon veröffentlicht,
   bricht er ab.
2. **Geprüft werden genau diese Dateien,** nicht ein zweiter Bau: Installation, Update von der vorigen Version, Fenster und Dialoge,
   Versionswechsel mit Daten, Containertest mit AMD64 und ARM64. Die vorige Version kommt aus den veröffentlichten Releases, und zwar nur, wenn
   ihre Signatur und Prüfsumme stimmen (`tools/release/vorige.mjs`).
3. **GitHub signiert und veröffentlicht nichts.** Der Ablauf hat nur Leserechte, und dort liegt weder ein Schlüssel noch ein anderes Geheimnis.
   Die Freigabe bleibt auf dem PC des Herausgebers (`freigeben.mjs`, `veroeffentlichen.mjs`), unverändert nach ADR 0009.
4. **Die Herkunft steht öffentlich im Lauf:** Commit, Lauf, Abbild der Rechner, Versionen der Werkzeuge und SHA-256 jeder Datei. Diese
   Prüfsummen müssen mit `SHA256SUMS` im Release übereinstimmen. `release-info.json` nennt denselben Commit.
5. **Fremde Werkzeuge sind festgelegt.** Actions und das Abbild für die ARM64-Nachbildung stehen mit ihrem Hash im Ablauf, Inno Setup mit
   Version, Prüfsumme und gültiger Signatur. Der Bau bleibt der aus `tools/package/`, er läuft weiterhin auch auf einem PC.
6. **Pull Requests, die das Bauen ändern, durchlaufen dasselbe.** Der vollständige Satz der Pakete wird dabei nicht abgelegt.

## Reihenfolge für ein Release
1. Version und `CHANGELOG.md` per Pull Request nach `main`.
2. Ablauf „Pakete“ auf `main` starten. Alle Prüfungen müssen bestanden sein.
3. `pakete-unsigniert` und das Protokoll aus `ergebnis-installation` herunterladen, Prüfsummen mit der Übersicht des Laufs vergleichen.
4. Das Tag auf genau diesen Commit setzen und auf dem PC des Herausgebers mit `freigeben.mjs` signieren.
5. Update mit den signierten Paketen testen, abnehmen, mit `veroeffentlichen.mjs` veröffentlichen.

## Was dafür anders wurde
- `docker.mjs` ruft Docker unter Linux direkt auf statt über WSL.
- Alpines GitLab weist die Rechner von GitHub ab. Dann kommen die Bauanleitungen der Alpine-Pakete vom Git-Spiegel des Projekts auf GitHub, aus
  demselben Commit. Die Quellen selbst werden wie bisher gegen die SHA-512-Listen darin geprüft.
- Die Prüfung auf persönliche Daten sucht auf den Rechnern von GitHub nicht nach dem Kontonamen. Er lautet dort `runner`, ein gewöhnliches Wort,
  und gehört niemandem. Alles andere sucht sie auch dort, auf einem PC ändert sich nichts.
- `auf-github.ps1` startet die Tests der Windows-Sandbox unverändert auf einem Rechner von GitHub und sperrt dafür das Netzwerk mit der Firewall.

## Was bleibt
- Die Rechner laufen mit Windows Server, nicht mit Windows 11. Smart App Control gibt es dort nicht. Die Abnahme auf einem echten PC ersetzt der
  Ablauf nicht.
- Das Update aus der App heraus braucht signierte Pakete und wird deshalb erst nach der Freigabe geprüft.
- Wer bei GitHub angemeldet ist, kann die unsignierten Pakete eines Laufs bis zu drei Tage lang herunterladen. Sie sind keine Veröffentlichung.
  Die Update-Suche der App bietet sie nicht an, und ohne Signatur nimmt die App sie nicht an.
- Eine noch vertrauliche Sicherheitskorrektur darf nicht über diesen Ablauf laufen, bevor sie bekannt gegeben wird. Er ist öffentlich.
- Ein Bau ist nicht auf das Byte wiederholbar, unter anderem wegen der Zeitangaben im Starter. `inhalt.json` nennt die Prüfsumme jeder Datei im
  Paket, damit lässt sich ein eigener Bau Datei für Datei vergleichen.

## Verworfen
- **Bei jedem Tag bauen (ADR 0009):** Das Tag stünde fest, bevor die Prüfungen bestanden sind.
- **Entwurf eines Releases durch den Ablauf:** bräuchte Schreibrechte. Das Artefakt reicht und löscht sich selbst.
- **Signieren auf GitHub mit dem eigenen Schlüssel:** aus denselben Gründen wie in ADR 0009.
- **Artifact Attestations:** eine zweite Signatur neben der eigenen, die die App nicht prüft. Lässt sich später ergänzen.
