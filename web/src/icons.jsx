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
  settings: (
    <>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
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
  orchestrator: (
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
  stop: <rect x="4" y="4" width="8" height="8" rx="1" />,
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
  pencil: <path d="m10.5 2.5 3 3-8 8H2.5v-3ZM9 4l3 3" />,
  globe: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M2.5 8h11M8 2.5c-2 2.8-2 8.2 0 11M8 2.5c2 2.8 2 8.2 0 11" />
    </>
  ),
  tool: <path d="M10 2.5a3.5 3.5 0 0 0-3.3 4.6L2.5 11.3l2.2 2.2 4.2-4.2A3.5 3.5 0 0 0 13.5 6l-2 .5-1.9-1.9.4-2.1Z" />,
  x: <path d="m4 4 8 8M12 4l-8 8" />,
  keyboard: (
    <>
      <rect x="1.5" y="4" width="13" height="8.5" rx="1.5" />
      <path d="M4 6.75h.5M6.5 6.75h.5M9 6.75h.5M11.5 6.75h.5M5 10h6" />
    </>
  ),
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
