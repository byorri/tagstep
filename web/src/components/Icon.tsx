import type { CalloutKind } from '../../../shared/document.ts';

// Line icons on a 24 × 24 grid, drawn with the current text colour. All are decorative (aria-hidden):
// every button that shows one also has a text label or an aria-label.
const PATHS = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  close: 'M6 6l12 12M18 6 6 18',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  today: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M12 14v.01',
  tag: 'M9 4 7 20M17 4l-2 16M4 9h16M3 15h16',
  question: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17v.01',
  settings:
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1-1-3-2 .3-1.3-1.3L17 5l-3-1-1 2h-2l-1-2-3 1 .3 2L6 8.3 4 8l-1 3 2 1v0l-2 1 1 3 2-.3L7.3 17 7 19l3 1 1-2h2l1 2 3-1-.3-2 1.3-1.3 2 .3 1-3z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9v.01',
  code: 'M9 7l-5 5 5 5M15 7l5 5-5 5',
  table: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
  heading: 'M6 4v16M18 4v16M6 12h12',
  columns: 'M4 5h16v14H4zM12 5v14',
  width: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6v.01M4.5 12v.01M4.5 18v.01',
  history: 'M4 12a8 8 0 1 0 2.3-5.6L4 8.7M4 4v4.7h4.7M12 8v4l3 2',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  focus: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 12h6',
  sidebar: 'M4 5h16v14H4zM9 5v14',
  outline: 'M4 6h16M8 12h12M8 18h12',
  check: 'M5 12l5 5 9-10',
  more: 'M5 12v.01M12 12v.01M19 12v.01',
  week: 'M4 6h16v14H4zM4 10h16M8 14h2M12 14h2M16 14h2',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17v.01',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  print: 'M7 9V4h10v5M7 17H4v-8h16v8h-3M7 14h10v6H7z',
  format: 'M4 6h16M8 10h12M8 14h12M4 18h16',
  cards: 'M7 4h13v13H7zM4 7v13h13',
  pen: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  play: 'M8 5v14l11-7z',
  stop: 'M7 7h10v10H7z',
  preview:
    'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  height: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
  flask: 'M9 3h6M10 3v6l-5.4 9.2A1.9 1.9 0 0 0 6.2 21h11.6a1.9 1.9 0 0 0 1.6-2.8L14 9V3M7.5 15h9',
  rows: 'M4 5h16v14H4zM4 12h16',
  reset: 'M4 12a8 8 0 1 0 2.3-5.6L4 8.7M4 4v4.7h4.7',
  device: 'M8 3h8v18H8zM11 18h2',
} as const;

export type IconName = keyof typeof PATHS;

const CALLOUT_PATHS: Record<CalloutKind, string> = {
  merksatz: 'M6 3h12v18l-6-4-6 4z',
  frage: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17v.01',
  fehler: 'M12 3 2 21h20L12 3zM12 10v5M12 18v.01',
  tipp: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
  erklaerung: 'M4 5h16v11H8l-4 4zM8 9h8M8 12h5',
  korrektur: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
};

function Svg({ path, size, strokeWidth }: { path: string; size: number; strokeWidth: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  );
}

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <Svg path={PATHS[name]} size={size} strokeWidth={2} />;
}

/** The symbol of a callout kind; slightly bolder so it carries the kind's colour at small sizes. */
export function KindIcon({ kind, size = 16 }: { kind: CalloutKind; size?: number }) {
  return <Svg path={CALLOUT_PATHS[kind]} size={size} strokeWidth={2.2} />;
}
