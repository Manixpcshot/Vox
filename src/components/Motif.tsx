import type { MotifId } from "../theme";

/**
 * One ornament per theme, drawn as an SVG pattern in a single ink colour.
 * It sits behind the glass at low opacity, so the panels get texture instead of
 * more saturation.
 */
export default function Motif({
  id,
  className = "motif",
  uid,
}: {
  id: MotifId;
  className?: string;
  uid?: string;
}) {
  const pattern = PATTERNS[id];
  const name = `motif-${uid ?? id}-${id}`;
  return (
    <svg className={className} aria-hidden="true" width="100%" height="100%">
      <defs>
        <pattern id={name} width={pattern.size} height={pattern.size} patternUnits="userSpaceOnUse">
          {pattern.nodes}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${name})`} />
    </svg>
  );
}

type Pattern = { size: number; nodes: React.ReactNode };

const flake = (x: number, y: number, r: number, scale: number) => (
  <g key={`${x}-${y}`} transform={`translate(${x} ${y}) scale(${scale}) rotate(${r})`}>
    <path
      d="M0 -11V11M-9.5 -5.5 9.5 5.5M-9.5 5.5 9.5 -5.5"
      stroke="currentColor"
      strokeWidth="1.05"
      strokeLinecap="round"
      fill="none"
    />
    <path
      d="M0 -7 3.2 -9.6M0 -7 -3.2 -9.6M0 7 3.2 9.6M0 7 -3.2 9.6"
      stroke="currentColor"
      strokeWidth="0.9"
      strokeLinecap="round"
      fill="none"
    />
  </g>
);

const PATTERNS: Record<MotifId, Pattern> = {
  // quiet constellation: dots of three sizes on a wide grid
  stars: {
    size: 132,
    nodes: (
      <>
        <circle cx="18" cy="26" r="1.1" fill="currentColor" />
        <circle cx="74" cy="58" r="1.5" fill="currentColor" />
        <circle cx="112" cy="20" r="0.9" fill="currentColor" />
        <circle cx="44" cy="98" r="1.2" fill="currentColor" />
        <circle cx="98" cy="116" r="0.9" fill="currentColor" />
        <path d="M74 52.5v11M68.5 58h11" stroke="currentColor" strokeWidth="0.7" opacity="0.7" />
      </>
    ),
  },
  // raking light: thin diagonals, echoing the copper accent
  rays: {
    size: 96,
    nodes: (
      <>
        <path d="M-24 96 96 -24M-24 128 128 -24M-24 64 64 -24" stroke="currentColor" strokeWidth="0.8" opacity="0.55" fill="none" />
        <circle cx="60" cy="60" r="1.2" fill="currentColor" />
      </>
    ),
  },
  // contour map: nested rings, calm and technical
  topo: {
    size: 160,
    nodes: (
      <>
        {[22, 38, 54, 70].map((r, index) => (
          <circle
            key={r}
            cx="80"
            cy="80"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth={index === 0 ? 1 : 0.75}
            opacity={0.9 - index * 0.16}
          />
        ))}
        <circle cx="80" cy="80" r="1.6" fill="currentColor" />
      </>
    ),
  },
  // fine drafting mesh
  grid: {
    size: 40,
    nodes: (
      <>
        <path d="M40 0H0V40" fill="none" stroke="currentColor" strokeWidth="0.7" />
        <path d="M20 0v40M0 20h40" fill="none" stroke="currentColor" strokeWidth="0.4" opacity="0.45" />
      </>
    ),
  },
  // winter: snowflakes over the pine, with a few stray specks
  snow: {
    size: 150,
    nodes: (
      <>
        {flake(34, 32, 0, 0.85)}
        {flake(112, 96, 34, 1.05)}
        {flake(78, 132, -18, 0.55)}
        <circle cx="20" cy="112" r="1.1" fill="currentColor" />
        <circle cx="96" cy="18" r="0.9" fill="currentColor" />
        <circle cx="140" cy="52" r="1.3" fill="currentColor" />
      </>
    ),
  },
  // still water: three thin sine bands
  waves: {
    size: 160,
    nodes: (
      <>
        <path d="M0 38q20-12 40 0t40 0 40 0 40 0" fill="none" stroke="currentColor" strokeWidth="0.9" opacity="0.7" />
        <path d="M0 78q20-12 40 0t40 0 40 0 40 0" fill="none" stroke="currentColor" strokeWidth="0.75" opacity="0.45" />
        <path d="M0 118q20-12 40 0t40 0 40 0 40 0" fill="none" stroke="currentColor" strokeWidth="0.6" opacity="0.28" />
      </>
    ),
  },
  // cold rain: sparse slanted strokes
  rain: {
    size: 96,
    nodes: (
      <>
        {[
          [10, 16],
          [42, 38],
          [68, 10],
          [26, 64],
          [84, 70],
          [54, 86],
        ].map(([x, y]) => (
          <path
            key={`${x}-${y}`}
            d={`M${x} ${y}l6 10`}
            stroke="currentColor"
            strokeWidth="1"
            strokeLinecap="round"
            opacity="0.6"
            fill="none"
          />
        ))}
        <circle cx="78" cy="34" r="1" fill="currentColor" opacity="0.5" />
      </>
    ),
  },
  // arcade: concentric arches
  arches: {
    size: 150,
    nodes: (
      <>
        {[26, 44, 62].map((r, index) => (
          <path
            key={r}
            d={`M ${75 - r} 82a ${r} ${r} 0 0 1 ${2 * r} 0`}
            fill="none"
            stroke="currentColor"
            strokeWidth={index === 0 ? 1.1 : 0.8}
            opacity={0.85 - index * 0.22}
          />
        ))}
        <circle cx="75" cy="82" r="1.5" fill="currentColor" />
      </>
    ),
  },
  // paper: hairline fibreglass
  paper: {
    size: 64,
    nodes: (
      <>
        <path d="M0 16h64M0 48h64" stroke="currentColor" strokeWidth="0.5" opacity="0.5" fill="none" />
        <path d="M16 0v64M48 0v64" stroke="currentColor" strokeWidth="0.4" opacity="0.3" fill="none" />
      </>
    ),
  },
};
