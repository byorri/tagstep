# ADR 0024: Freigaben und Release automatisch, Bau privat

- Status: **angenommen** (01.01.2027), nach bestandenem Probelauf mit Testschlüssel. Vorgeschlagen am 30.12.2026. Gilt ab
  0.7.0-beta.11.
- Ändert: ADR 0009 (Signatur auf GitHub statt auf dem PC). Ersetzt den nie in Kraft gesetzten ADR 0023.

## Problem
Ein Release verlangt heute Terminalschritte auf einem bestimmten Rechner. Der Entwurf aus ADR 0023 hätte unsignierte Pakete als
Artefakt im öffentlichen Repository abgelegt, für angemeldete GitHub-Nutzer herunterladbar.

## Entscheidung
1. **Drei Freigaben des Herausgebers:** Merge in der Entwicklung; Merge des Vorschlags, der den Quellcode veröffentlicht; Merge des
   Release-Antrags, der signiert und veröffentlicht. Die letzten beiden liegen in einem privaten Freigabe-Repository, zu dem
   Agenten keinen Zugang haben.
2. **Übernommen werden Dateien, keine Geschichte:** ein Export nach festen Regeln, erneut erzeugt und verglichen nach der Freigabe.
3. **Bau und Prüfung privat.** Öffentlich werden nur der Quellcode und das fertige Release.
4. **Jobs mit Code des Kandidaten bekommen keinen Schlüssel.** Signieren und Veröffentlichen sind getrennte Jobs mit je einem
   Schlüssel; ihre Skripte stammen aus einer fest eingetragenen, geprüften SHA.
5. **Die Ed25519-Updatesignatur entsteht auf GitHub.** Der Notfallschlüssel bleibt offline.
6. **Die Windows-Codesignatur ist davon unabhängig** und weiterhin nicht vorhanden. Auch ein freigegebenes Setup hat keine.

## Folgen
- Wer das GitHub-Konto des Herausgebers oder GitHub selbst kontrolliert, kann gültige Updates erzeugen. Das war mit dem Schlüssel
  auf dem eigenen Rechner nicht so.
- Im kostenlosen Tarif kann GitHub in einem privaten Repository keine Pflichtfreigabe erzwingen. Die Freigaben sind durch den Zugang
  und durch Bedingungen im Ablauf gesichert.
- Der öffentliche Lauf mit der Herkunft aus ADR 0023 entfällt. Nachvollziehbar bleiben Commit, Tag und signierte Prüfsummen.
- Manipulierte Abhängigkeiten könnten die Pakete verändern, ohne dass die Prüfungen es erkennen.

## Verworfen
- **Bau im öffentlichen Repository (ADR 0023):** unsignierte Pakete öffentlich.
- **Signieren auf dem eigenen Rechner beibehalten:** nicht ohne Terminal und bestimmtes Gerät.
