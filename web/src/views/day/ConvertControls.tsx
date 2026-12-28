// "Umwandeln" where the learner meets it (ADR 0021): in the block menu (⋮⋮) and in the toolbar that floats at marked
// text, with the same ten kinds and the icons of the toolbar above the notes; and the question before a loss.
import { SideMenuExtension } from '@blocknote/core/extensions';
import {
  FormattingToolbar,
  FormattingToolbarController,
  getFormattingToolbarItems,
  useBlockNoteEditor,
  useComponentsContext,
  useEditorState,
  useExtensionState,
  usePortalElement,
} from '@blocknote/react';
import { flip, offset, shift } from '@floating-ui/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { type Block, CALLOUT_LABELS, type CalloutKind } from '../../../../shared/document.ts';
import { Icon, KindIcon } from '../../components/Icon.tsx';
import {
  BULLET,
  CODE,
  type ConvertRequest,
  convert,
  HEADING,
  marker,
  NUMBERED,
  pickedForBlock,
  pickedIn,
  TEXT,
} from '../../editor/convert.ts';
import { type ConvertTo, isAlready } from '../../editor/convertOps.ts';
import { schema } from '../../editor/schema.tsx';

const kindIcon = (kind: CalloutKind) => (
  <span className="lp-kindicon" data-kind={kind}>
    <KindIcon kind={kind} size={18} />
  </span>
);
const TARGETS: { label: string; icon: ReactNode; to: ConvertTo }[] = [
  { label: 'Normaler Text', icon: <Icon name="text" size={18} />, to: TEXT },
  { label: 'Überschrift', icon: <Icon name="heading" size={18} />, to: HEADING },
  { label: 'Frage', icon: kindIcon('frage'), to: marker('frage') },
  { label: 'Merksatz', icon: kindIcon('merksatz'), to: marker('merksatz') },
  { label: 'Fehler', icon: kindIcon('fehler'), to: marker('fehler') },
  { label: 'Tipp', icon: kindIcon('tipp'), to: marker('tipp') },
  { label: 'Erklärung', icon: kindIcon('erklaerung'), to: marker('erklaerung') },
  { label: 'Aufzählung', icon: <Icon name="list" size={18} />, to: BULLET },
  { label: 'Nummerierte Liste', icon: <Icon name="numbered" size={18} />, to: NUMBERED },
  { label: 'Codeblock', icon: <Icon name="code" size={18} />, to: CODE },
];

/** the name of what a block is now, also for the kinds that are not offered here */
function nameOf(b: Block): string {
  const target = TARGETS.find((t) => isAlready(b, t.to));
  if (target) return target.label;
  if (b.type === 'callout') return CALLOUT_LABELS[b.props?.kind as CalloutKind] ?? 'Markierung';
  return { quote: 'Zitat', checkListItem: 'Checkliste', toggleListItem: 'Aufklappbare Liste' }[b.type] ?? 'Block';
}
const nameOfTarget = (to: ConvertTo) => nameOf({ id: '', type: to.type, props: to.props });

/** "Umwandeln in" in the block menu; with several blocks marked it says how many it means */
export function ConvertItem() {
  const editor = useBlockNoteEditor(schema);
  const Components = useComponentsContext();
  const portalElement = usePortalElement();
  const id = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.blockId });
  const block = id ? editor.getBlock(id) : undefined;
  if (!Components || !block) return null;
  const picked = pickedForBlock(editor, block.id);
  const blocks = picked.ids.flatMap((b) => (editor.getBlock(b) as unknown as Block | undefined) ?? []);
  const able = blocks.filter((b) => Array.isArray(b.content) && (blocks.length === 1 || b.type !== 'codeBlock'));
  if (!able.length) return null; // a picture, a table, a preview
  const Menu = Components.Generic.Menu;
  // beside the block menu a phone has no room for the names: there the types open below the entry
  const position = matchMedia('(max-width: 430px)').matches ? 'bottom-start' : 'right';
  return (
    <Menu.Root position={position} sub={true} portalElement={portalElement}>
      <Menu.Trigger sub={true}>
        <Menu.Item className="bn-menu-item" subTrigger={true}>
          {able.length > 1 ? `${able.length} Blöcke umwandeln in` : 'Umwandeln in'}
        </Menu.Item>
      </Menu.Trigger>
      <Menu.Dropdown sub={true} className="bn-menu-dropdown lp-convertmenu">
        {TARGETS.map(({ label, icon, to }) => (
          <Menu.Item
            key={label}
            className="bn-menu-item"
            icon={icon}
            checked={able.every((b) => isAlready(b, to))}
            onClick={() => convert(editor, picked, to)}
          >
            {label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu.Root>
  );
}

/** The kind of the marked text in the floating toolbar: BlockNote's own select knows neither markers nor code. */
function ConvertSelect() {
  const editor = useBlockNoteEditor(schema);
  const Components = useComponentsContext();
  const portalElement = usePortalElement();
  const first = useEditorState({
    editor,
    selector: ({ editor }) => {
      const blocks = pickedIn(editor.prosemirrorState).ids.map((id) => editor.getBlock(id) as unknown as Block);
      return blocks.find((b) => Array.isArray(b?.content)) ?? null;
    },
  });
  if (!Components || !first) return null;
  const items = TARGETS.map(({ label, icon, to }) => ({
    text: label,
    icon,
    isSelected: isAlready(first, to),
    onClick: () => {
      convert(editor, pickedIn(editor.prosemirrorState), to, true);
    },
  }));
  // a quote or a check list: its name stands on the button, but it is no choice here
  const other = { text: nameOf(first), icon: <Icon name="text" size={18} />, isSelected: true, isDisabled: true };
  return (
    <Components.FormattingToolbar.Select
      className="bn-toolbar-select"
      items={items.some((i) => i.isSelected) ? items : [{ ...other, onClick: () => {} }, ...items]}
      portalElement={portalElement}
    />
  );
}

const LpFormattingToolbar = () => (
  <FormattingToolbar>
    <ConvertSelect key="convertSelect" />
    {getFormattingToolbarItems().filter((item) => item.key !== 'blockTypeSelect')}
  </FormattingToolbar>
);

/** the lower edge of the toolbar above the notes, as long as it is in view: nothing may float over it */
const toolbarEdge = () =>
  Math.max(0, document.querySelector('.lp-editorcard .lp-toolbar')?.getBoundingClientRect().bottom ?? 0);
const FLOATING = {
  useFloatingOptions: {
    middleware: [offset(10), shift({ padding: 4 }), flip(() => ({ padding: { top: toolbarEdge() + 4, bottom: 4 } }))],
  },
};

/** BlockNote's floating toolbar with our select; it stands below the marked text rather than over our toolbar. */
export const ConvertToolbar = () => (
  <FormattingToolbarController formattingToolbar={LpFormattingToolbar} floatingUIOptions={FLOATING} />
);

/** Before a conversion that cannot keep everything: what would be lost, and the choice to leave the block as it is. */
export function ConvertDialog({ request, onClose }: { request: ConvertRequest; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="lp-dialog lp-convert" onClose={onClose} aria-labelledby="lp-convert-title">
      <h2 id="lp-convert-title">In „{nameOfTarget(request.to)}“ umwandeln?</h2>
      <p>Der Text bleibt vollständig. Diese Angaben lassen sich nicht übernehmen und entfallen:</p>
      <ul>
        {request.losses.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {request.sources.length > 0 && (
        <p>
          {request.sources.length === 1
            ? `Die Quelle „${request.sources[0]}“ bleibt als Text am Ende stehen.`
            : 'Die Quellen bleiben als Text am Ende der Blöcke stehen.'}
        </p>
      )}
      <div className="lp-dialog__actions">
        <button type="button" className="lp-btn" onClick={() => ref.current?.close()}>
          Abbrechen
        </button>
        <button
          type="button"
          className="lp-btn lp-btn--primary"
          onClick={() => {
            ref.current?.close();
            request.run();
          }}
        >
          Umwandeln
        </button>
      </div>
    </dialog>
  );
}
