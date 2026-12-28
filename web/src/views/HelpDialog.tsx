import { useEffect, useRef } from 'react';
import { APP_NAME } from '../../../shared/product.ts';

const KEYS: [string, string][] = [
  ['Strg + K', 'Suchen, Tag öffnen, Befehle'],
  ['Strg + V', 'Screenshot, Code aus VS Code oder Text einfügen'],
  ['/', 'Am Zeilenanfang: Block einfügen (Frage, Merksatz, Code, Tabelle …)'],
  ['#', 'Thema vergeben, zum Beispiel #css'],
  ['## / - / 1.', 'Am Zeilenanfang, dann Leertaste: Überschrift / Aufzählung / nummerierte Liste'],
  ['Strg + Umschalt + 1 bis 5', 'Umwandeln in Frage, Merksatz, Fehler, Tipp oder Erklärung'],
  ['Strg + Umschalt + 7 / 8 / 9', 'Umwandeln in nummerierte Liste / Aufzählung / Checkliste'],
  ['Rücktaste am Blockanfang', 'Macht aus Überschrift, Liste oder Markierung wieder normalen Text'],
  ['Strg + Umschalt + F', 'Fokusmodus an/aus'],
  ['Strg + <', 'Seitenleiste ein-/ausblenden'],
  ['Strg + Z / Strg + Y', 'Rückgängig / Wiederholen'],
  ['Strg + B / I / U', 'Fett / kursiv / unterstrichen'],
  ['Strg + E', 'Inline-Code'],
  ['Tab / Umschalt + Tab', 'Einrücken / ausrücken, auch die Antwort unter einer Frage'],
  ['Strg + Umschalt + ↑ / ↓', 'Block nach oben / unten verschieben'],
  ['Block am Griff ⋮⋮ ziehen', 'Am linken oder rechten Rand eines anderen Blocks abgelegt: daneben, in Spalten'],
  ['Griff ⋮⋮ anklicken', 'Blockmenü: Umwandeln in, Frage dazu, neben den Block darüber, Spalten auflösen'],
  ['← / → auf dem Spaltentrenner', 'Spaltenbreite ändern; Pos1 oder Doppelklick macht beide gleich breit'],
  ['Tab im Codeblock', 'HTML/CSS: Emmet-Kürzel erweitern (ul>li*3, df, .karte display: flex), sonst einrücken'],
  ['Enter im Codeblock', 'Neue Zeile mit passender Einrückung; Umschalt + Enter verlässt den Codeblock'],
  ['Leertaste, dann 1 / 2 / 3', 'Beim Wiederholen: Antwort zeigen, dann Gewusst / Unsicher / Nicht gewusst'],
  ['?', 'Diese Hilfe'],
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    // a click on the backdrop closes; <dialog> handles Escape itself
    // biome-ignore lint/a11y/useKeyWithClickEvents: see above
    <dialog
      ref={ref}
      className="lp-dialog"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      aria-labelledby="lp-help-title"
    >
      <div className="lp-dialog__head">
        <h2 id="lp-help-title">Tastenkürzel und Hilfe</h2>
        <button type="button" className="lp-btn lp-btn--ghost" onClick={() => ref.current?.close()} autoFocus>
          Schließen
        </button>
      </div>
      <p>Alles geht auch ohne Kürzel: über die Werkzeugleiste über dem Text und das Menü links.</p>
      <table className="lp-keys">
        <tbody>
          {KEYS.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">
                <kbd>{k}</kbd>
              </th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>So arbeitet {APP_NAME}</h3>
      <ul>
        <li>Jeder Tag ist eine Seite. Datum und Kalenderwoche ergeben sich automatisch.</li>
        <li>Gespeichert wird beim Tippen. Ohne Verbindung bleibt alles auf diesem Gerät und wird nachgereicht.</li>
        <li>Themen, Fragen und Merksätze sind nur Ansichten auf deine Tage. Nichts muss doppelt eingetragen werden.</li>
        <li>
          Eine Frage wird zur Lernkarte unter „Wiederholen“, sobald die Antwort eingerückt unter ihr steht: nach der
          Frage Enter, dann Tab.
        </li>
        <li>
          Erst mitschreiben, später ordnen: Markiere Text und wähle in der Werkzeugleiste zum Beispiel „Merksatz“.
          Umgewandelt wird genau das Markierte, auch ein einzelner Satz oder mehrere Blöcke. Ohne Markierung gilt der
          Absatz mit dem Cursor. Alle Typen stehen im Blockmenü am Griff ⋮⋮ unter „Umwandeln in“ und in der Leiste am
          markierten Text.
        </li>
        <li>
          Würde beim Umwandeln etwas entfallen, etwa ein Termin zum Nachfragen, fragt {APP_NAME} vorher. Eine Quelle
          bleibt als Text stehen. Strg + Z nimmt jede Umwandlung in einem Schritt zurück.
        </li>
        <li>Wird aus einem Codeblock normaler Text, gelten Wörter mit #, etwa #box in CSS, danach als Thema.</li>
        <li>
          „Vorschau“ an einem HTML-, CSS- oder JavaScript-Codeblock stellt eine Live-Vorschau in die Mitschrift, die dem
          Code beim Tippen folgt.
        </li>
        <li>
          „Ausprobieren“ öffnet eine Kopie des Codes in der Spielwiese. Die Mitschrift ändert sich erst mit „In die
          Mitschrift übernehmen“.
        </li>
        <li>
          „Formatieren“ an einem Codeblock ordnet Einrückung und Leerzeichen. Fehlerhafter Code bleibt unverändert.
        </li>
        <li>PDF: am Tag oder in der Wochenübersicht „PDF“ wählen, dann im Druckfenster „Als PDF speichern“.</li>
        <li>
          Wurde ein Tag gleichzeitig auf zwei Geräten geändert, geht nichts verloren: die zweite Fassung liegt unter
          „Versionen“.
        </li>
      </ul>
    </dialog>
  );
}
