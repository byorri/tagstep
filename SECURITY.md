# Sicherheitsrichtlinie

*English: please report vulnerabilities privately via **Security → Report a vulnerability** in this repository, not as
a public issue. Reports in English are welcome.*

## Eine Sicherheitslücke melden

Bitte **nicht** als öffentliches Issue. In diesem Repository unter **Security → Report a vulnerability** lässt sich eine
vertrauliche Meldung anlegen, die nur die Betreuer sehen. Dafür ist ein GitHub-Konto nötig.

Hilfreich sind:

- die Version (*Einstellungen → Version und Updates*) und die Variante: Windows-App, Docker oder aus dem Quellcode
- die Schritte, mit denen sich das Problem nachstellen lässt, und was ein Angreifer damit erreicht
- welche Voraussetzungen er braucht, zum Beispiel Zugriff auf das Heimnetz oder ein angemeldetes Gerät

Bitte keine echten Mitschriften, Datenbanken, Sicherungen, Passwörter oder Zugangsdaten mitschicken, auch keine
fremden. Ein leerer Datenordner mit Beispieltext genügt (`npm run beispieldaten`).

Tagstep ist ein kleines Projekt ohne feste Bereitschaft. Eine Antwortzeit wird deshalb nicht zugesagt. Bitte
veröffentliche Einzelheiten erst, wenn es eine Korrektur gibt oder ein Zeitpunkt vereinbart ist.

## Unterstützte Versionen

Korrekturen gibt es nur für die neueste Version. Solange Tagstep eine Beta ist, werden ältere Beta-Versionen nicht
nachgebessert.

## Wovor Tagstep schützt

Tagstep ist für eine Person und deren Geräte gedacht. Die Einzelheiten stehen in
[docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md#sicherheit). Als Sicherheitslücke zählt besonders, wenn sich einer dieser
Punkte umgehen lässt:

- Ohne Anmeldung sind weder Einträge noch Bilder, Suche, Export oder Sicherungen erreichbar.
- Eine fremde Webseite kann im Browser eines angemeldeten Nutzers nichts lesen oder ändern.
- Code aus der Spielwiese kommt nicht an die Mitschrift, die Sitzung oder das Netz.
- Die App bietet nur Updates an, deren Beschreibung vom Herausgeber signiert ist und deren Prüfsumme stimmt.
- Eine hochgeladene Datei oder eine Sicherungsdatei schreibt nie außerhalb des Datenordners.
- Das Passwort lässt sich nicht durch viele Versuche erraten, auch nicht mit wechselnden Adressen, und wer es versucht, sperrt damit
  kein Gerät aus, das schon angemeldet war.
- Ein vergessenes Passwort lässt sich nur mit Schreibzugriff auf den Datenordner ersetzen, nicht über eine Anfrage an den Server.

## Bekannte Grenzen

Diese Punkte sind bewusst so und keine Sicherheitslücken:

- Einträge, Bilder und Sicherungen liegen unverschlüsselt auf der Festplatte. Das Passwort schützt den Zugang über den
  Browser, nicht die Dateien. Den Schutz der Dateien übernehmen das Benutzerkonto und eine Laufwerksverschlüsselung.
- Programme unter demselben Benutzerkonto und Administratoren des Servers können die Daten lesen und das Passwort ersetzen.
- Sehr häufige Passwörter wie `12345678` sind trotz der Bremse zu erraten: Alle unbekannten Geräte zusammen haben 960 Versuche am Tag
  ([ADR 0022](docs/adr/0022-passwort-raten.md)).
- Tagstep ist nicht dafür gebaut, ohne vorgeschalteten Schutz im Internet zu stehen. Vorgesehen sind der Zugriff am
  selben PC, ein eigenes VPN wie Tailscale oder ein Reverse Proxy mit HTTPS.
- Das Windows-Setup hat keine Windows-Codesignatur, siehe
  [EINSCHRAENKUNGEN.md](EINSCHRAENKUNGEN.md#windows-setup-ist-nicht-digital-signiert).
