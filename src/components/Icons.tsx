import type { ReactNode } from "react";

const shapes = {
  mic: (
    <>
      <path d="M12 3.2a3 3 0 0 0-3 3v5.8a3 3 0 0 0 6 0V6.2a3 3 0 0 0-3-3z" />
      <path d="M5.4 11.2a6.6 6.6 0 0 0 13.2 0M12 17.8v3" />
    </>
  ),
  stop: <rect x="6.4" y="6.4" width="11.2" height="11.2" rx="2.6" fill="currentColor" stroke="none" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.6" />
      <path d="M15 9V6.6A2.6 2.6 0 0 0 12.4 4H6.6A2.6 2.6 0 0 0 4 6.6v5.8A2.6 2.6 0 0 0 6.6 15H9" />
    </>
  ),
  check: <path d="M4.5 12.6 9.4 17.5 19.5 6.6" />,
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.8h5V7M6.6 7l.9 12.2A1.8 1.8 0 0 0 9.3 21h5.4a1.8 1.8 0 0 0 1.8-1.8L17.4 7" />
      <path d="M10.4 11v6M13.6 11v6" />
    </>
  ),
  download: <path d="M12 3.5v11m0 0 4.2-4.2M12 14.5 7.8 10.3M4.5 17.5v1.6A1.9 1.9 0 0 0 6.4 21h11.2a1.9 1.9 0 0 0 1.9-1.9v-1.6" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M3.6 12h16.8M12 3.6c2.4 2.3 3.6 5.2 3.6 8.4s-1.2 6.1-3.6 8.4c-2.4-2.3-3.6-5.2-3.6-8.4S9.6 5.9 12 3.6z" />
    </>
  ),
  sliders: (
    <>
      <path d="M5 6.5h14M5 12h14M5 17.5h14" />
      <circle cx="9" cy="6.5" r="2.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="2.1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="17.5" r="2.1" fill="currentColor" stroke="none" />
    </>
  ),
  sparkles: (
    <>
      <path d="M12 3.4l1.5 4.1 4.1 1.5-4.1 1.5L12 14.6l-1.5-4.1L6.4 9l4.1-1.5L12 3.4z" />
      <path d="M18.2 14.4l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8.8-2.1zM5.4 15l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6L3.2 17l1.6-.6.6-1.4z" />
    </>
  ),
  folder: <path d="M3.6 7.4A2.4 2.4 0 0 1 6 5h3.1l1.9 2.2h6.9a2.4 2.4 0 0 1 2.4 2.4v7A2.4 2.4 0 0 1 18 19H6a2.4 2.4 0 0 1-2.4-2.4V7.4z" />,
  refresh: <path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v4.2h-4.2" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  minimize: <path d="M5 12h14" />,
  maximize: <rect x="6" y="6" width="12" height="12" rx="1.6" />,
  restore: (
    <>
      <rect x="5" y="8" width="11" height="11" rx="1.6" />
      <path d="M9 8V6.6A1.6 1.6 0 0 1 10.6 5H18a1.6 1.6 0 0 1 1.6 1.6v7" />
    </>
  ),
  power: <path d="M12 3.5v7.2M6.8 6.6a8 8 0 1 0 10.4 0" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7.6V12l3 1.9" />
    </>
  ),
  play: <path d="M8 5.5v13l10-6.5z" />,
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.2" />
      <path d="M15.5 15.5 20 20" />
    </>
  ),
  arrowDown: <path d="M12 4v13m0 0 5-5m-5 5-5-5" />,
  arrowUp: <path d="M12 20V7m0 0 5 5m-5-5-5 5" />,
  arrowRight: <path d="M4 12h13m0 0-5-5m5 5-5 5" />,
  layers: (
    <>
      <path d="M12 3.6 20.4 8 12 12.4 3.6 8 12 3.6z" />
      <path d="M3.6 12.4 12 16.8l8.4-4.4M3.6 16.6 12 21l8.4-4.4" />
    </>
  ),
  wave: <path d="M4 12h1.5M8.2 8v8M12 4.8v14.4M15.8 8.6v6.8M20 11.2v1.6" />,
  // the mark itself: five bars whose ends trace a V, matching the app icon
  vox: (
    <>
      <rect x="2.3" y="3.1" width="2.6" height="12" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="6.5" y="4.1" width="2.6" height="13" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="10.7" y="5.1" width="2.6" height="14" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="14.9" y="4.1" width="2.6" height="13" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="19.1" y="3.1" width="2.6" height="12" rx="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4.4 21 19.6H3L12 4.4z" />
      <path d="M12 10v4.2M12 17.2v.2" />
    </>
  ),
  file: (
    <>
      <path d="M13.6 3.6H7.4A2.4 2.4 0 0 0 5 6v12a2.4 2.4 0 0 0 2.4 2.4h9.2A2.4 2.4 0 0 0 19 18V9l-5.4-5.4z" />
      <path d="M13.4 3.8V9H19" />
    </>
  ),
  cpu: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="2.4" />
      <path d="M10 3.4v3.2M14 3.4v3.2M10 17.4v3.2M14 17.4v3.2M3.4 10h3.2M3.4 14h3.2M17.4 10h3.2M17.4 14h3.2" />
    </>
  ),
  github: (
    <path d="M9.2 20.4c-4 1.2-4-2.1-5.6-2.6m11.2 5v-3.5c0-1 .1-1.4-.5-2 2.3-.3 4.7-1.2 4.7-5.2a4 4 0 0 0-1.1-2.8 3.7 3.7 0 0 0-.1-2.8s-1-.3-3.2 1.2a11 11 0 0 0-5.7 0C6.7 6.2 5.7 6.5 5.7 6.5a3.7 3.7 0 0 0-.1 2.8A4 4 0 0 0 4.5 12c0 4 2.4 4.9 4.7 5.2-.6.6-.6 1.2-.5 2v3.5" />
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 11v5.4M12 7.8v.2" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof shapes;

export function Icon({
  name,
  size = 20,
  stroke = 1.85,
  className,
}: {
  name: IconName;
  size?: number;
  stroke?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name]}
    </svg>
  );
}
