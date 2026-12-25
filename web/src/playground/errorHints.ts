// Short German hints for the error messages beginners meet most, written by hand: they say what the message
// means and where to look, never what the code should be. Edge/Chrome and Safari word their messages differently.
const HINTS: [RegExp, (m: RegExpExecArray) => string][] = [
  [
    /(?:^|\s)(?:ReferenceError: )?([\w$]+) is not defined|Can't find variable: ([\w$]+)/,
    (m) => `„${m[1] ?? m[2]}“ ist nicht definiert: Tippfehler im Namen, oder fehlt let, const oder function?`,
  ],
  [
    /Cannot (?:read|set) propert(?:y|ies) of (null|undefined)(?: \((?:reading|setting) '([^']+)'\))?|(null|undefined) is not an object/,
    (m) =>
      `Zugriff auf ${m[1] ?? m[3]}${m[2] ? ` (bei „${m[2]}“)` : ''}: Gibt es das Element oder den Wert schon? Bei querySelector: Stimmt der Selektor, und steht das Skript nach dem HTML?`,
  ],
  [
    /([\w$.[\]'"]+) is not a function/,
    (m) => `„${m[1]}“ ist keine Funktion: Tippfehler im Namen, oder ist der Wert etwas anderes als gedacht?`,
  ],
  [
    /Assignment to constant variable|Attempted to assign to readonly property/,
    () => 'Eine mit const deklarierte Variable bekommt keinen neuen Wert: Hier passt let.',
  ],
  [
    /Identifier '([^']+)' has already been declared|Cannot declare a (?:let|const) variable twice: '([^']+)'/,
    (m) => `„${m[1] ?? m[2]}“ ist schon deklariert: Deklaration entfernen oder einen anderen Namen wählen.`,
  ],
  [
    /Maximum call stack size exceeded|Maximum call stack size/,
    () => 'Eine Funktion ruft sich ohne Ende selbst auf: Fehlt die Abbruchbedingung?',
  ],
  [
    /is not iterable/,
    () => 'Hier wird über etwas geschleift, das keine Liste ist: Ist es ein Array oder eine NodeList?',
  ],
  [
    /Unexpected token|Unexpected end of (?:input|script)|missing \) after|Unexpected identifier|Unterminated|Invalid or unexpected token|Unexpected EOF/,
    () =>
      'Syntaxfehler: Eine Klammer, ein Anführungszeichen oder ein Komma fehlt oder ist zu viel. Formatieren zeigt oft die Stelle.',
  ],
];

export function errorHint(message: string): string | null {
  for (const [re, hint] of HINTS) {
    const m = re.exec(message);
    if (m) return hint(m);
  }
  return null;
}
