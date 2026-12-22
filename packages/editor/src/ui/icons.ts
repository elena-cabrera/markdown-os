/** Inline SVG icons, taken from v1 (index.html and wysiwyg*.js). */
const svg = (body: string, stroke = "1.7") =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
  plus: svg('<path d="M12 5v14M5 12h14"/>', "1.8"),
  minus: svg('<path d="M5 12h14"/>', "1.8"),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
  edit: svg('<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/>'),
  fullscreen: svg('<path d="M8 3H3v5M21 8V3h-5M16 21h5v-5M3 16v5h5"/>'),
  check: svg('<path d="M20 7L9 18l-5-5"/>', "1.9"),
  trash: svg(
    '<path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M7 7l1 12a1 1 0 0 0 1 .9h6a1 1 0 0 0 1-.9l1-12"/><path d="M10 11v6M14 11v6"/>',
  ),
  /** The table handles' rounded trash can. */
  bin: svg(
    '<path d="m19.5 5.5l-.62 10.025c-.158 2.561-.237 3.842-.88 4.763a4 4 0 0 1-1.2 1.128c-.957.584-2.24.584-4.806.584c-2.57 0-3.855 0-4.814-.585a4 4 0 0 1-1.2-1.13c-.642-.922-.72-2.205-.874-4.77L4.5 5.5M3 5.5h18m-4.944 0l-.683-1.408c-.453-.936-.68-1.403-1.071-1.695a2 2 0 0 0-.275-.172C13.594 2 13.074 2 12.035 2c-1.066 0-1.599 0-2.04.234a2 2 0 0 0-.278.18c-.395.303-.616.788-1.058 1.757L8.053 5.5m1.447 11v-6m5 6v-6"/>',
    "1.5",
  ),
  resetZoom: svg(
    '<path d="m21 21l-6-6M3.268 12.043A7.02 7.02 0 0 0 9.902 17a7.01 7.01 0 0 0 7.043-6.131a7 7 0 0 0-5.314-7.672A7.02 7.02 0 0 0 3.39 7.6"/><path d="M3 4v4h4"/>',
    "2",
  ),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>', "1.8"),
  alignLeft: svg('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>', "1.8"),
  alignCenter: svg('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>', "1.8"),
  alignRight: svg('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>', "1.8"),
  brokenImage: svg(
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 16l5-5 4 4M14 13l2-2 5 5"/><path d="M4 4l16 16"/>',
  ),
} as const;

export type IconName = keyof typeof icons;
