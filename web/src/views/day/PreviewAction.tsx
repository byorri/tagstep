// "Vorschau" at an HTML, CSS or JavaScript block (ADR 0006): shows the section's result in the notes, below the code
// or beside it. A preview that is already there is never moved unasked: the button leads to it and offers the move.
import { useBlockNoteEditor, useComponentsContext, usePortalElement } from '@blocknote/react';
import { closeHistory } from '@tiptap/pm/history';
import { TextSelection } from '@tiptap/pm/state';
import { useRef } from 'react';
import { Icon, type IconName } from '../../components/Icon.tsx';
import { applyColumnChange, newId } from '../../editor/columns.ts';
import { previewPlaces } from '../../editor/previewPlaces.ts';
import { documentOf, type LpEditor, schema } from '../../editor/schema.tsx';
import { flashBlock } from './useJumpToBlock.ts';

/** Runs a change as one undo step of its own; the cursor stays at its place in the text, also when that block moves. */
function changeInPlace<T>(editor: LpEditor, change: () => T): T {
  const { block } = editor.getTextCursorPosition();
  const offset = editor.prosemirrorState.selection.$head.parentOffset;
  editor.transact((tr) => closeHistory(tr));
  const result = change();
  editor.transact((tr) => closeHistory(tr));
  if (Array.isArray(block.content) && editor.getBlock(block.id)) {
    editor.setTextCursorPosition(block.id, 'start');
    editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, tr.selection.from + offset)));
  }
  return result;
}

export function PreviewAction({
  id,
  sideBySide,
  onMenu,
}: {
  id: string;
  /** false in a narrow editor, where columns stand below each other: "daneben" would not be beside */
  sideBySide: boolean;
  /** the menu opened, or closed and the block may stand somewhere else now; in between the buttons stay in place */
  onMenu: (open: boolean) => void;
}) {
  const editor = useBlockNoteEditor(schema);
  const Components = useComponentsContext();
  const portalElement = usePortalElement();
  const focusBefore = useRef<Element | null>(null);
  const places = () => previewPlaces(documentOf(editor), id, newId);
  const { existing, beside } = places();
  const choice = sideBySide && !!beside;

  const show = (to: 'jump' | 'below' | 'beside') => {
    // worked out again: the notes may have changed since the buttons were drawn
    const now = places();
    let preview = now.existing;
    if (to === 'beside' && now.beside) {
      changeInPlace(editor, () => applyColumnChange(editor, now.beside));
      preview = places().existing;
    } else if (!preview) {
      preview = changeInPlace(editor, () => editor.insertBlocks([{ type: 'codePreview' }], now.below, 'after'))[0].id;
    }
    onMenu(false);
    // on touch the on-screen keyboard would cover the preview; otherwise writing goes on in the code
    if (window.matchMedia('(pointer: coarse)').matches) (document.activeElement as HTMLElement | null)?.blur();
    else editor.focus();
    focusBefore.current = null;
    // the preview draws itself in the next frame, only then it has its height
    const target = preview;
    if (target)
      requestAnimationFrame(() => flashBlock(editor.domElement ?? null, target, to === 'jump' ? 'center' : 'nearest'));
  };

  const button = (
    <button
      type="button"
      className="lp-blockaction"
      onMouseDown={(e) => e.preventDefault()}
      onClick={choice ? undefined : () => show(existing ? 'jump' : 'below')}
      title={
        existing ? 'Zur Live-Vorschau dieses Abschnitts' : 'Das Ergebnis als Live-Vorschau in der Mitschrift zeigen'
      }
    >
      <Icon name="preview" size={16} />
      <span className="lp-blockaction__label">Vorschau</span>
    </button>
  );
  if (!choice || !Components) return button;

  const Menu = Components.Generic.Menu;
  const item = (to: 'jump' | 'below' | 'beside', icon: IconName, title: string, hint: string) => (
    <Menu.Item className="lp-menuitem" icon={<Icon name={icon} size={18} />} onClick={() => show(to)}>
      <span className="lp-menuitem__title">{title}</span>
      <span className="lp-menuitem__hint">{hint}</span>
    </Menu.Item>
  );
  return (
    <Menu.Root
      position="bottom-start"
      portalElement={portalElement}
      onOpenChange={(open) => {
        onMenu(open);
        if (open) focusBefore.current = document.activeElement;
        // closed without a choice (Esc, click elsewhere): back to the code or the button
        else (focusBefore.current as HTMLElement | null)?.focus({ preventScroll: true });
      }}
    >
      <Menu.Trigger>{button}</Menu.Trigger>
      <Menu.Dropdown className="lp-menu">
        {existing
          ? item('jump', 'preview', 'Zur Live-Vorschau springen', 'Sie zeigt schon den Code dieses Abschnitts')
          : item('below', 'preview', 'Live-Vorschau', 'Unter dem Code')}
        {existing
          ? item(
              'beside',
              'columns',
              'Neben diesen Codeblock verschieben',
              'Die vorhandene Live-Vorschau wechselt den Platz',
            )
          : item('beside', 'columns', 'Live-Vorschau daneben', 'Rechts neben diesem Codeblock')}
      </Menu.Dropdown>
    </Menu.Root>
  );
}
