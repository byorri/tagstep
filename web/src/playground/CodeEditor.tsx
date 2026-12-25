// One file of the playground in CodeMirror 6 (ADR 0006): line numbers, matching brackets, closing brackets,
// quotes and HTML tags, search, VS Code's keys. Emmet on Tab uses the code block's own function
// (editor/codeKeys.ts), so both behave alike; comments are CodeMirror's, with the same keys. No completion popup and no hints while typing: the code is the
// learner's own.
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { WebLanguage } from '../../../shared/playground.ts';
import { tabEdit } from '../editor/codeKeys.ts';

// colours from the design tokens, so light and dark follow the app (tokens.css, --syntax-*)
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], color: 'var(--syntax-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: 'var(--syntax-string)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit], color: 'var(--syntax-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--syntax-comment)', fontStyle: 'italic' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--syntax-tag)' },
  { tag: [t.attributeName, t.propertyName, t.className, t.labelName], color: 'var(--syntax-attr)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syntax-function)' },
  { tag: [t.definition(t.variableName), t.typeName], color: 'var(--syntax-definition)' },
  { tag: t.invalid, color: 'var(--syntax-invalid)', textDecoration: 'underline wavy' },
]);

const LANGUAGES = { html: () => html({ autoCloseTags: true }), css: () => css(), javascript: () => javascript() };

export type CodeEditorHandle = {
  /** replace the whole text as one undo step (Zurücksetzen, Formatieren) */
  replace: (text: string) => void;
  focusLine: (line: number) => void;
  focus: () => void;
};

type Props = {
  language: WebLanguage;
  value: string;
  label: string;
  onChange: (text: string) => void;
  onRun: () => void;
  onFormat: () => void;
};

export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(
  { language, value, label, onChange, onRun, onFormat },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onRun, onFormat });
  handlers.current = { onChange, onRun, onFormat };

  // created once per file; later values come from the editor itself, the prop is only the start
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new editor would lose the file's undo history
  useEffect(() => {
    const emmet = (v: EditorView) => {
      const sel = v.state.selection.main;
      if (!sel.empty) return false;
      const edit = tabEdit(language, v.state.doc.toString(), sel.head);
      if (!edit) return false;
      v.dispatch({
        changes: { from: edit.from, to: edit.to, insert: edit.text },
        selection: { anchor: edit.cursor },
        userEvent: 'input.complete',
        scrollIntoView: true,
      });
      return true;
    };
    const created = new EditorView({
      parent: host.current as HTMLDivElement,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          syntaxHighlighting(highlight),
          LANGUAGES[language](),
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                handlers.current.onRun();
                return true;
              },
            },
            {
              key: 'Shift-Alt-f',
              run: () => {
                handlers.current.onFormat();
                return true;
              },
            },
            // Strg+# is VS Code's key for comments on a German keyboard
            { key: 'Mod-#', run: toggleComment },
            { key: 'Tab', run: emmet },
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) handlers.current.onChange(u.state.doc.toString());
          }),
          EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false', autocapitalize: 'off' }),
          EditorState.tabSize.of(2),
        ],
      }),
    });
    view.current = created;
    return () => {
      created.destroy();
      view.current = null;
    };
  }, [language]);

  useImperativeHandle(ref, () => ({
    replace: (text) => {
      const v = view.current;
      if (!v || v.state.doc.toString() === text) return;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, userEvent: 'input.replace' });
    },
    focusLine: (line) => {
      const v = view.current;
      if (!v) return;
      const at = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
      v.dispatch({ selection: { anchor: at.from }, scrollIntoView: true });
      v.focus();
    },
    focus: () => view.current?.focus(),
  }));

  return <div className="lp-code-editor" ref={host} />;
});
