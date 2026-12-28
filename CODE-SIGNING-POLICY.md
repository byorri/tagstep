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

## Safeguards

Some safeguards are enforced by software. Others are rules that the maintainer follows. This page keeps them apart.

**Enforced by GitHub, without exceptions for the maintainer**

- `main` cannot be pushed to directly, overwritten or deleted. It only changes through pull requests.
- A pull request can only be merged after the four required checks have passed: type check, lint, tests and build on Linux and
  on Windows, browser tests, and known vulnerabilities in dependencies.
- The files and the tag of a published release cannot be changed afterwards.

As the owner of the repository, the maintainer could change these settings.

**Enforced by the project's own software**

- Tagstep only offers updates with a valid release signature and a matching checksum, see [Release signature](#release-signature).
- The release tool refuses to create that signature if a checksum is wrong, if the release tag does not point to the commit
  the package names, or if the installation test of exactly this installer has not passed.
- The key for the release signature is encrypted. Using it takes a passphrase that only the maintainer knows.

**Rules without technical enforcement**

- The maintainer approves every merge. GitHub does not check this, because the project has a single maintainer and GitHub
  does not require a separate review.
- Code, tests and documentation are created with extensive AI assistance. AI tools may only merge or publish after the
  maintainer has approved that step. They work with the access the maintainer gives them, so this is a rule and not a technical
  barrier. AI tools never approve or create a signature.
- Changes proposed by anyone else are reviewed by the maintainer before they are merged.
- Every GitHub account with write access uses multi-factor authentication.

## What gets signed

| File | Purpose |
| --- | --- |
| `Tagstep-Setup-<version>.exe` | Installer for Windows |
| `LernPilot.exe` | Launcher, installed with the app (the name dates from before the project was renamed) |
| `unins000.exe` | Uninstaller |

These rules will apply to every signature. None of them is enforced by a signing service yet, because none is in use. Once
that changes, this page will say which of them are enforced.

- Only files built from the source code in [this repository](https://github.com/byorri/tagstep) on GitHub-hosted runners are
  signed.
- The maintainer approves every signature manually, for one specific release.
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

## Schutzmaßnahmen

Manche Schutzmaßnahmen erzwingt eine Software, andere sind Regeln, an die sich die Projektleitung hält. Beides steht hier
getrennt.

**Von GitHub erzwungen, ohne Ausnahme für die Projektleitung**

- In `main` lässt sich nicht direkt schreiben, der Zweig lässt sich weder überschreiben noch löschen. Er ändert sich nur über
  Pull Requests.
- Ein Pull Request lässt sich erst übernehmen, wenn die vier vorgeschriebenen Prüfungen bestanden sind: Typen, Lint, Tests und
  Build unter Linux und unter Windows, Browsertests sowie bekannte Schwachstellen in Abhängigkeiten.
- Die Dateien und das Tag einer veröffentlichten Version lassen sich nachträglich nicht ändern.

Als Eigentümer des Repositorys könnte die Projektleitung diese Einstellungen ändern.

**Von der eigenen Software erzwungen**

- Tagstep bietet nur Updates mit gültiger Release-Signatur und passender Prüfsumme an, siehe [Release-Signatur](#release-signatur).
- Das Release-Werkzeug verweigert diese Signatur, wenn eine Prüfsumme nicht stimmt, das Tag nicht auf den Commit zeigt, den das
  Paket nennt, oder der Installationstest mit genau diesem Setup nicht bestanden ist.
- Der Schlüssel für die Release-Signatur ist verschlüsselt. Benutzen lässt er sich nur mit einer Passphrase, die allein die
  Projektleitung kennt.

**Regeln ohne technischen Zwang**

- Die Projektleitung gibt jede Übernahme frei. GitHub prüft das nicht, denn das Projekt hat nur eine verantwortliche Person, und
  GitHub verlangt keine gesonderte Freigabe.
- Code, Tests und Dokumentation entstehen mit umfangreicher KI-Unterstützung. KI-Werkzeuge dürfen nur übernehmen
  oder veröffentlichen, was die Projektleitung vorher freigegeben hat. Sie arbeiten mit den Zugängen, die sie von ihr bekommen.
  Das ist deshalb eine Regel und keine technische Sperre. Eine Signatur geben KI-Werkzeuge nie frei und erstellen sie nie.
- Vorschläge anderer prüft die Projektleitung vor der Übernahme.
- Jedes GitHub-Konto mit Schreibrechten nutzt die Mehrfaktor-Anmeldung.

## Was signiert wird

| Datei | Zweck |
| --- | --- |
| `Tagstep-Setup-<Version>.exe` | Installationsprogramm für Windows |
| `LernPilot.exe` | Startprogramm der installierten App (der Name stammt aus der Zeit vor der Umbenennung) |
| `unins000.exe` | Deinstallationsprogramm |

Diese Regeln gelten künftig für jede Signatur. Noch erzwingt sie kein Signaturdienst, weil keiner im Einsatz ist. Ändert sich
das, steht hier, welche davon erzwungen werden.

- Signiert werden nur Dateien, die aus dem Quellcode [dieses Repositorys](https://github.com/byorri/tagstep) auf Rechnern von
  GitHub gebaut wurden.
- Die Projektleitung gibt jede Signatur von Hand für genau eine Version frei.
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
