import { SuggestionMenu } from '@blocknote/core/extensions';
import type { CalloutKind } from '../../../../shared/document.ts';
import { Icon, type IconName, KindIcon } from '../../components/Icon.tsx';
import { CODE, convertForTool, HEADING, marker } from '../../editor/convert.ts';
import { addColumns, insertBlockOfType, insertMarker, type LpEditor } from '../../editor/schema.tsx';

type Tool =
  | { id: 'image' | 'code' | 'tag' | 'heading' | 'table' | 'columns'; label: string; icon: IconName }
  | { id: CalloutKind; label: string; kind: CalloutKind };

// Order = how often it is used while taking notes in class. The slash menu (/) offers everything else.
const TOOLS: Tool[] = [
  { id: 'image', label: 'Bild', icon: 'image' },
  { id: 'code', label: 'Code', icon: 'code' },
  { id: 'frage', label: 'Frage', kind: 'frage' },
  { id: 'merksatz', label: 'Merksatz', kind: 'merksatz' },
  { id: 'fehler', label: 'Fehler', kind: 'fehler' },
  { id: 'tipp', label: 'Tipp', kind: 'tipp' },
  { id: 'erklaerung', label: 'Erklärung', kind: 'erklaerung' },
  { id: 'tag', label: 'Thema', icon: 'tag' },
  { id: 'heading', label: 'Überschrift', icon: 'heading' },
  { id: 'table', label: 'Tabelle', icon: 'table' },
  { id: 'columns', label: 'Spalten', icon: 'columns' },
];

/**
 * Marked text, or a paragraph with the cursor in it, turns into what the tool stands for; elsewhere, and in an empty
 * line, the tool inserts its block (ADR 0021).
 */
export function EditorToolbar({ editor, onImage }: { editor: LpEditor; onImage: () => void }) {
  const run = (tool: Tool) => {
    if ('kind' in tool) return convertForTool(editor, marker(tool.kind)) || insertMarker(editor, tool.kind);
    switch (tool.id) {
      case 'image':
        return onImage();
      case 'code':
        return convertForTool(editor, CODE) || insertBlockOfType(editor, 'codeBlock');
      case 'table':
        return insertBlockOfType(editor, 'table');
      case 'heading':
        return convertForTool(editor, HEADING) || insertBlockOfType(editor, 'heading');
      case 'columns':
        return addColumns(editor);
      case 'tag':
        editor.focus();
        editor.getExtension(SuggestionMenu)?.openSuggestionMenu('#');
    }
  };
  return (
    <div className="lp-toolbar" role="toolbar" aria-label="Einfügen">
      {TOOLS.map((tool) => (
        <button
          key={tool.id}
          type="button"
          className="lp-tool"
          data-kind={'kind' in tool ? tool.kind : undefined}
          // where the label is hidden (day.css) it returns as a tooltip; the name stays for screen readers
          aria-label={tool.label}
          // keep the cursor in the editor, so the block lands where the user was writing
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run(tool)}
        >
          {'kind' in tool ? <KindIcon kind={tool.kind} size={18} /> : <Icon name={tool.icon} size={18} />}
          <span className="lp-tool__label">{tool.label}</span>
        </button>
      ))}
    </div>
  );
}
