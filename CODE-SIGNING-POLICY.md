# Code signing policy

*Eine deutsche Fassung steht [weiter unten](#richtlinie-zur-codesignatur).*

## Status

Tagstep releases do not carry a Windows code signature yet. This page describes the rules that will apply once they do.
Until then, compare the checksum of the installer with `SHA256SUMS` in the
[release](https://github.com/byorri/tagstep/releases) before you start it.

## Roles

| Role | Person |
| --- | --- |
| Committer and reviewer | [Orhan Eren](https://github.com/byorri) |
| Approver for signing requests | [Orhan Eren](https://github.com/byorri) |

- Multi-factor authentication is required for every GitHub account with write access.
- The `main` branch only changes through pull requests that pass all required checks.
- Changes proposed by anyone else are reviewed by a committer before they are merged.
- Code, tests and documentation are created with extensive AI assistance. These changes follow the same path: they pass
  all required checks, and nothing is merged without the approval of the maintainer. No AI tool can approve a signing
  request.

## What gets signed

| File | Purpose |
| --- | --- |
| `Tagstep-Setup-<version>.exe` | Installer for Windows |
| `LernPilot.exe` | Launcher, installed with the app (the name dates from before the project was renamed) |
| `unins000.exe` | Uninstaller |

- Only files built from the source code in [this repository](https://github.com/byorri/tagstep) by its GitHub Actions
  release workflow on GitHub-hosted runners are signed.
- Every signing request is approved manually, for one specific release.
- Product name and product version are set in every signed file and match the release.
- Third-party binaries are never signed as Tagstep. The bundled `node.exe` keeps the original signature of the OpenJS
  Foundation.

## Release signature

The Windows signature does not replace the project's own release signature. The release manifest and `SHA256SUMS` are
signed with an Ed25519 key that only the maintainer holds. It is protected by a passphrase and never stored in the
repository or in CI. Tagstep only offers updates whose manifest carries a valid signature and whose checksum matches.

## Privacy policy

Tagstep stores all entries, images and backups on your own computer or server. It does not send entries, images or usage
data to the project or to third parties, and it contains no telemetry.

Tagstep only connects to other systems in these cases:

- **Updates:** Tagstep looks for updates only when you start the check, or at most once a day if you have allowed it, and
  downloads one only when you ask for it. It then contacts GitHub, without signing in. GitHub receives the usual connection
  data such as your IP address, see the [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).
- **Images from other websites:** if you paste web content that contains images, your browser loads them from the original
  website whenever you open that day. The website receives your IP address, but not the address of your Tagstep
  installation.
- **Additional backup folder:** if you configure one, for example on a NAS, backups are copied there unencrypted.

All connections are listed under
[Verbindungen nach außen](docs/ARCHITEKTUR.md#verbindungen-nach-außen) (in German).

## Changes to your system and uninstallation

The installer does not need administrator rights. Starting Tagstep together with Windows is optional and not
preselected. To remove Tagstep, use *Settings → Apps → Installed apps → Tagstep → Uninstall*. The uninstaller asks
whether your data should be deleted as well and keeps it by default.

## Checking a signature

Open the file properties in Windows and select *Digital Signatures*, or run this in PowerShell:

```powershell
Get-AuthenticodeSignature .\Tagstep-Setup-<version>.exe | Format-List Status, SignerCertificate, TimeStamperCertificate
```

`Status` must be `Valid`.

## Reporting a problem

Please report security issues, or a signed file that you believe violates this policy, privately via
**Security → Report a vulnerability** in this repository.

---

# Richtlinie zur Codesignatur

## Stand

Tagstep-Versionen tragen noch keine Windows-Codesignatur. Diese Seite beschreibt die Regeln, die gelten, sobald es so
weit ist. Bis dahin lässt sich das Setup vor dem Start über seine
[Prüfsumme](INSTALLATION-WINDOWS.md#installieren) prüfen.

## Rollen

| Rolle | Person |
| --- | --- |
| Änderungen und Prüfung | [Orhan Eren](https://github.com/byorri) |
| Freigabe jeder Signatur | [Orhan Eren](https://github.com/byorri) |

- Für jedes GitHub-Konto mit Schreibrechten ist die Mehrfaktor-Anmeldung Pflicht.
- Der Zweig `main` ändert sich nur über Pull Requests, bei denen alle vorgeschriebenen Prüfungen bestanden sind.
- Vorschläge anderer werden vor der Übernahme geprüft.
- Code, Tests und Dokumentation entstehen mit umfangreicher KI-Unterstützung. Für diese Änderungen gilt derselbe Weg: Sie
  bestehen alle vorgeschriebenen Prüfungen, und nichts wird ohne Freigabe der Projektleitung übernommen. Kein KI-Werkzeug kann
  eine Signatur freigeben.

## Was signiert wird

| Datei | Zweck |
| --- | --- |
| `Tagstep-Setup-<Version>.exe` | Installationsprogramm für Windows |
| `LernPilot.exe` | Startprogramm der installierten App (der Name stammt aus der Zeit vor der Umbenennung) |
| `unins000.exe` | Deinstallationsprogramm |

- Signiert werden nur Dateien, die der Release-Workflow (GitHub Actions) aus dem Quellcode [dieses
  Repositorys](https://github.com/byorri/tagstep) auf Rechnern von GitHub gebaut hat.
- Jede Signatur wird von Hand für genau eine Version freigegeben.
- Produktname und Produktversion stehen in jeder signierten Datei und stimmen mit der Version überein.
- Programme anderer Hersteller werden nie als Tagstep signiert. Die mitgelieferte `node.exe` behält die Signatur der
  OpenJS Foundation.

## Release-Signatur

Die Windows-Signatur ersetzt die eigene Release-Signatur nicht. Die Beschreibung jeder Version und `SHA256SUMS` sind mit
einem Ed25519-Schlüssel signiert, den nur die Projektleitung hat. Er ist mit einer Passphrase geschützt und liegt nie im
Repository oder in der CI. Tagstep bietet nur Updates an, deren Beschreibung gültig signiert ist und deren Prüfsumme stimmt.

## Datenschutz

Tagstep speichert Einträge, Bilder und Sicherungen auf dem eigenen Computer oder Server. Es sendet weder Einträge noch
Bilder oder Nutzungsdaten an das Projekt oder an Dritte und enthält keine Telemetrie.

Verbindungen zu anderen Systemen gibt es nur in diesen Fällen:

- **Updates:** Tagstep sucht nur auf Knopfdruck, oder höchstens einmal am Tag, wenn das erlaubt wurde, und lädt ein Update nur
  auf Wunsch. Es fragt dann ohne Anmeldung bei GitHub an. GitHub erfährt übliche Verbindungsdaten wie die IP-Adresse. Es
  gilt die [Datenschutzerklärung von GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).
- **Bilder fremder Webseiten:** Enthält eingefügter Webinhalt Bilder, lädt der Browser sie beim Öffnen des Tages von der
  ursprünglichen Webseite. Diese erfährt die IP-Adresse, aber nicht die Adresse der Tagstep-Installation.
- **Weiteres Sicherungsziel:** Ist eines eingetragen, zum Beispiel auf einem NAS, werden Sicherungen unverschlüsselt
  dorthin kopiert.

Alle Verbindungen stehen unter [Verbindungen nach außen](docs/ARCHITEKTUR.md#verbindungen-nach-außen).

## Änderungen am System und Deinstallation

Das Setup braucht keine Administratorrechte. Der gemeinsame Start mit Windows ist freiwillig und nicht vorausgewählt.
Entfernen lässt sich Tagstep über *Einstellungen → Apps → Installierte Apps → Tagstep → Deinstallieren*. Dabei fragt
Tagstep, ob auch die Daten gelöscht werden sollen. Vorausgewählt ist, sie zu behalten.

## Signatur prüfen

In den Dateieigenschaften unter *Digitale Signaturen*, oder in PowerShell mit dem Befehl aus dem englischen Teil. Der
Wert bei `Status` muss `Valid` lauten.

## Problem melden

Sicherheitslücken oder eine signierte Datei, die gegen diese Richtlinie verstößt, bitte vertraulich über
**Security → Report a vulnerability** in diesem Repository melden.
