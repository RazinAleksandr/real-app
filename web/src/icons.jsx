// Hand-drawn 16px line icons (codicon-like), stroke = currentColor.

const P = {
  graph: (
    <>
      <circle cx="4" cy="4" r="1.8" />
      <circle cx="12" cy="4" r="1.8" />
      <circle cx="8" cy="12" r="1.8" />
      <path d="M5.4 5.2 7 10.5M10.6 5.2 9 10.5M5.8 4h4.4" />
    </>
  ),
  inbox: (
    <>
      <path d="M2 9.5V13h12V9.5" />
      <path d="M2 9.5 4 3h8l2 6.5h-3.5a2.5 2.5 0 0 1-5 0H2Z" />
    </>
  ),
  remote: (
    <>
      <circle cx="8" cy="8" r="1.4" />
      <path d="M5.2 5.2a4 4 0 0 0 0 5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.1 3.1a7 7 0 0 0 0 9.8M12.9 3.1a7 7 0 0 1 0 9.8" />
    </>
  ),
  // a classic cog: eight teeth and a hole (the sun below, with rays, is Appearance)
  settings: (
    <>
      <path d="M6.94 3.22L7.14 1.46A6.6 6.6 0 0 1 8.86 1.46L9.06 3.22A4.9 4.9 0 0 1 10.63 3.87L12.02 2.76A6.6 6.6 0 0 1 13.24 3.98L12.13 5.37A4.9 4.9 0 0 1 12.78 6.94L14.54 7.14A6.6 6.6 0 0 1 14.54 8.86L12.78 9.06A4.9 4.9 0 0 1 12.13 10.63L13.24 12.02A6.6 6.6 0 0 1 12.02 13.24L10.63 12.13A4.9 4.9 0 0 1 9.06 12.78L8.86 14.54A6.6 6.6 0 0 1 7.14 14.54L6.94 12.78A4.9 4.9 0 0 1 5.37 12.13L3.98 13.24A6.6 6.6 0 0 1 2.76 12.02L3.87 10.63A4.9 4.9 0 0 1 3.22 9.06L1.46 8.86A6.6 6.6 0 0 1 1.46 7.14L3.22 6.94A4.9 4.9 0 0 1 3.87 5.37L2.76 3.98A6.6 6.6 0 0 1 3.98 2.76L5.37 3.87A4.9 4.9 0 0 1 6.94 3.22Z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  gauge: (
    <>
      <path d="M2.5 11.5a5.5 5.5 0 1 1 11 0" />
      <path d="M8 11.5l2.6-3.4" />
      <circle cx="8" cy="11.5" r="0.9" />
    </>
  ),
  star: <path d="M8 1.9l1.85 3.85 4.2.55-3.07 2.92.78 4.18L8 11.36 4.24 13.4l.78-4.18L1.95 6.3l4.2-.55Z" />,
  plus: <path d="M8 3v10M3 8h10" />,
  // the order of a list: an arrow up and an arrow down
  sort: <path d="M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10M8.5 10.5 11 13l2.5-2.5" />,
  minus: <path d="M3 8h10" />,
  reset: <path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5V5h2.5" />,
  sun: (
    <>
      <circle cx="8" cy="8" r="2.6" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
    </>
  ),
  bell: (
    <>
      <path d="M4 11V7a4 4 0 0 1 8 0v4l1.2 1.5H2.8L4 11Z" />
      <path d="M6.6 14a1.5 1.5 0 0 0 2.8 0" />
    </>
  ),
  keyboard: (
    <>
      <rect x="1.5" y="4" width="13" height="8" rx="1.2" />
      <path d="M4 6.5h.01M6.3 6.5h.01M8.6 6.5h.01M10.9 6.5h.01M4 9h.01M12 6.5h.01M5.5 9.5h5M12 9h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7.2V11M8 5h.01" />
    </>
  ),
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  chevronRight: <path d="M6 3.5 10.5 8 6 12.5" />,
  chevronDown: <path d="M3.5 6 8 10.5 12.5 6" />,
  back: <path d="M10 3.5 5.5 8l4.5 4.5" />,
  split: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <path d="M8 2.5v11" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4" />
      <path d="m10 10 3.5 3.5" />
    </>
  ),
  pin: <path d="M6 2h4l-.5 4 2.5 2.5H4L6.5 6 6 2ZM8 8.5V14" />,
  refresh: <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5" />,
  code: <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13" />,
  windowOpen: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M2 6h12" />
    </>
  ),
  windowClose: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M6 7.5l4 3M10 7.5l-4 3" />
    </>
  ),
  save: (
    <>
      <path d="M3 2.5h8l2 2V13.5H3Z" />
      <path d="M5.5 2.5v3h5v-3M5 13.5V9.5h6v4" />
    </>
  ),
  subagent: (
    <>
      <circle cx="8" cy="8" r="2" />
      <circle cx="8" cy="8" r="5.5" strokeDasharray="2 2" />
    </>
  ),
  folder: <path d="M2 4.5V12.5h12V5.5H8L6.5 4H2.5Z" />,
  chat: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z" />,
  archive: (
    <>
      <rect x="2" y="3" width="12" height="3" />
      <path d="M3 6v7h10V6M6.5 8.5h3" />
    </>
  ),
  terminal: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
      <path d="m4.5 6 2 2-2 2M8 10.5h3.5" />
    </>
  ),
  home: <path d="M2.5 7.5 8 3l5.5 4.5M4 6.5v7h8v-7" />,
  // a branch (⑂): a chat branched from another
  people: (
    <>
      <circle cx="6" cy="5.4" r="2.3" />
      <path d="M1.8 13c.3-2.6 2-4 4.2-4s3.9 1.4 4.2 4M10.3 3.3a2.2 2.2 0 0 1 0 4.2M11.8 9.3c1.500.5 2.300 1.800 2.500 3.700" />
    </>
  ),
  link: <path d="M6.5 9.500 9.500 6.500M7 4.500l1.300-1.300a2.700 2.700 0 0 1 3.900 3.900L10.900 8.400M9 11.500l-1.300 1.300a2.700 2.700 0 0 1-3.900-3.900l1.300-1.300" />,
  key: (
    <>
      <circle cx="5" cy="11" r="2.6" />
      <path d="m7 9 5.500-5.500M10.500 5.500l2 2" />
    </>
  ),
  branch: (
    <>
      <circle cx="5" cy="3.5" r="1.5" />
      <circle cx="5" cy="12.5" r="1.5" />
      <circle cx="11" cy="4.5" r="1.5" />
      <path d="M5 5v6M11 6c0 3-6 2.5-6 5" />
    </>
  ),
  stop: <rect x="4" y="4" width="8" height="8" rx="1" />,
  pause: <path d="M5.5 3.5v9M10.5 3.5v9" />,
  // the Journal: a notebook with a ribbon
  grid: (
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1.2" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1.2" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1.2" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1.2" />
    </>
  ),
  journal: (
    <>
      <path d="M3.5 2.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8Z" />
      <path d="M5.5 2.5v11M8.5 2.5v3.5l1.25-1 1.25 1V2.5" />
    </>
  ),
  mic: (
    <>
      <rect x="6" y="2" width="4" height="7.5" rx="2" />
      <path d="M3.5 8a4.5 4.5 0 0 0 9 0M8 12.5V14" />
    </>
  ),
  image: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <circle cx="5.75" cy="6.25" r="1.1" />
      <path d="m2.5 12 3.8-3.6 2.4 2.2 2-1.8 2.8 2.7" />
    </>
  ),
  trash: <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5" />,
  // "Real picks the place": a small spark
  sparkle: <path d="M8 2.5 9.2 6.8 13.5 8 9.2 9.2 8 13.5 6.8 9.2 2.5 8 6.8 6.8Z" />,
  // a note into a chat's input: a speech bubble with a plus
  chatAdd: (
    <>
      <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z" />
      <path d="M8 5.1v3.3M6.35 6.75h3.3" />
    </>
  ),
  // a part of a note: an opening quote
  quote: <path d="M3 12.5V9.5c0-2.7 1.2-4.4 3.5-5.5M3 9.5h3.5v3H3ZM9.5 12.5V9.5c0-2.7 1.2-4.4 3.5-5.5M9.5 9.5H13v3H9.5Z" />,
  play: <path d="M5 3.5v9l7-4.5Z" />,
  copy: (
    <>
      <rect x="5" y="5" width="8.5" height="8.5" rx="1" />
      <path d="M3 10.5V3h7.5" />
    </>
  ),
  more: (
    <>
      <circle cx="3.5" cy="8" r=".8" />
      <circle cx="8" cy="8" r=".8" />
      <circle cx="12.5" cy="8" r=".8" />
    </>
  ),
  fit: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  // back from a zoomed tile: the corners pointing in
  restore: <path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5" />,
  // the Wall: terminals side by side, one wide on top
  wall: (
    <>
      <rect x="1.5" y="2" width="13" height="5" rx="1" />
      <rect x="1.5" y="9" width="6" height="5" rx="1" />
      <rect x="8.5" y="9" width="6" height="5" rx="1" />
      <path d="m3.5 4 1 .75-1 .75" />
    </>
  ),
  desktop: (
    <>
      <rect x="1.75" y="2.5" width="12.5" height="8.5" rx="1.6" />
      <path d="M8 11v2.5M5.25 13.5h5.5" />
    </>
  ),
  phone: (
    <>
      <rect x="4.25" y="1.5" width="7.5" height="13" rx="1.8" />
      <path d="M7 12.25h2" />
    </>
  ),
  sidebar: (
    <>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.2" />
      <path d="M6 2.75v10.5" />
    </>
  ),
  layout: (
    <>
      <circle cx="8" cy="3.5" r="1.5" />
      <circle cx="3.5" cy="12" r="1.5" />
      <circle cx="12.5" cy="12" r="1.5" />
      <path d="M7.2 4.8 4.3 10.7M8.8 4.8l2.9 5.9" />
    </>
  ),
  send: <path d="M2.5 8 13.5 3l-3.5 10.5-2.5-4.5Z" />,
  user: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
    </>
  ),
  check: <path d="m3.5 8.5 3 3 6-7" />,
  menu: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  bell: <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3ZM6.5 14h3" />,
  arrowUp: <path d="M8 13V3.5M3.5 7.5 8 3l4.5 4.5" />,
  arrowDown: <path d="M8 3v9.5M3.5 8.5 8 13l4.5-4.5" />,
  file: <path d="M4 2h5.5L12.5 5v9h-8.5ZM9.5 2v3h3" />,
  // an attachment: a paper clip
  paperclip: <path d="M10.5 4.5 5.6 9.4a1.3 1.3 0 0 0 1.9 1.9l5-5a2.6 2.6 0 0 0-3.7-3.7l-5.1 5.1a3.9 3.9 0 0 0 5.5 5.5l4.3-4.3" />,
  // a reminder: a clock
  clock: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 4.75V8l2.25 1.5" />
    </>
  ),
  pencil: <path d="m10.5 2.5 3 3-8 8H2.5v-3ZM9 4l3 3" />,
  globe: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M2.5 8h11M8 2.5c-2 2.8-2 8.2 0 11M8 2.5c2 2.8 2 8.2 0 11" />
    </>
  ),
  tool: <path d="M10 2.5a3.5 3.5 0 0 0-3.3 4.6L2.5 11.3l2.2 2.2 4.2-4.2A3.5 3.5 0 0 0 13.5 6l-2 .5-1.9-1.9.4-2.1Z" />,
  x: <path d="m4 4 8 8M12 4l-8 8" />,
  // the narrow window's tab bar and toolbars (the iPhone app's Spaces, Map, compose, Which Notes, General)
  layers: <path d="M8 2.5 14 5.5 8 8.5 2 5.5ZM2 8.25l6 3 6-3M2 11l6 3 6-3" />,
  map: <path d="M2 4.25 6 2.5l4 1.75 4-1.75v9.25l-4 1.75-4-1.75-4 1.75ZM6 2.5v9.25M10 4.25v9.25" />,
  compose: <path d="M7.5 3H3.5a1 1 0 0 0-1 1v8.5a1 1 0 0 0 1 1H12a1 1 0 0 0 1-1v-4M11.5 2l2.5 2.5-5.5 5.5H6V7.5Z" />,
  filter: <path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />,
  flame: <path d="M9 1.7c.3 2 1.2 3.2 2.3 4.3 1 1 1.7 2.2 1.7 3.8a5 5 0 0 1-10 0c0-1.5.6-2.7 1.5-3.6.2 1.2.8 1.9 1.7 2.1C5.9 5.6 6.9 3.2 9 1.7Z" />,
  text: <path d="M3 4h10M3 8h10M3 12h6" />,
  waveform: <path d="M2.5 6.5v3M5.25 4v8M8 2.5v11M10.75 5v6M13.5 6.5v3" />,
  tray: <path d="M2 9.5V13h12V9.5M2 9.5 3.5 3.5h9L14 9.5h-3.5a2.5 2.5 0 0 1-5 0Z" />,
  keyboard: (
    <>
      <rect x="1.5" y="4" width="13" height="8.5" rx="1.5" />
      <path d="M4 6.75h.5M6.5 6.75h.5M9 6.75h.5M11.5 6.75h.5M5 10h6" />
    </>
  ),
  // Board: a whiteboard on an easel (the activity bar), then the board's tools
  board: (
    <>
      <rect x="2" y="2.5" width="12" height="8.5" rx="1" />
      <path d="M8 11v1.5M5.5 14.5 8 12.5l2.5 2M4.5 8.5l2-2.5 1.5 1.5 2.5-3" />
    </>
  ),
  bSelect: <path d="M4 2.5v10.5l3-2.8 2 4.3 1.6-.8-2-4.2 4.1-.4Z" />,
  bHand: <path d="M5.5 8.5V4a1 1 0 0 1 2 0v3.5V3a1 1 0 0 1 2 0v4.5V4a1 1 0 0 1 2 0v5.5c0 2.5-1.6 4.5-4 4.5-1.5 0-2.4-.6-3.3-1.8L2.6 9.7a1 1 0 0 1 1.5-1.3l1.4 1.3" />,
  bRect: <rect x="2.5" y="3.5" width="11" height="9" rx="1.2" />,
  bDiamond: <path d="M8 2.2 13.8 8 8 13.8 2.2 8Z" />,
  bEllipse: <ellipse cx="8" cy="8" rx="5.8" ry="4.8" />,
  bArrow: <path d="M2.5 13.5 13 3M7.5 3H13v5.5" />,
  bLine: <path d="M2.5 13.5 13.5 2.5" />,
  bText: <path d="M3 4V2.8h10V4M8 2.8v10.7M6 13.5h4" />,
  bSticky: <path d="M2.5 2.5h11v7l-4 4h-7ZM13.5 9.5h-4v4" />,
  bEraser: <path d="m6 13.5-3.2-3.2a1 1 0 0 1 0-1.4L8.9 2.8a1 1 0 0 1 1.4 0l3 3a1 1 0 0 1 0 1.4L7.1 13.5ZM5.2 6.5l4.6 4.6M7 13.5h6.5" />,
  undo: <path d="M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a4 4 0 0 1 0 8H7" />,
  redo: <path d="m10.5 3.5 3 3-3 3M13.5 6.5h-7a4 4 0 0 0 0 8H9" />,
};

export default function Icon({ name, size = 16, className, title, strokeWidth = 1.25 }) {
  const content = P[name];
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title ? <title>{title}</title> : null}
      {content}
    </svg>
  );
}
