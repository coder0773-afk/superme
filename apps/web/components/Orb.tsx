import { useId } from 'react';

/** The Super Me mark: a diamond of dots, larger towards the centre. */
export function Orb({ size = 120, animate = false, mono, n = 4 }: { size?: number; animate?: boolean; mono?: string; n?: 3 | 4 }) {
  const id = 'og' + useId().replace(/[^a-z0-9]/gi, '');
  const radii = n === 3 ? [0.46, 0.42, 0.33, 0.22] : [0.42, 0.4, 0.34, 0.26, 0.17];
  const dots: React.ReactNode[] = [];
  for (let y = -n; y <= n; y++) for (let x = -n; x <= n; x++) {
    const d = Math.abs(x) + Math.abs(y);
    if (d > n) continue;
    dots.push(<circle key={`${x},${y}`} className={`od od${d}`} cx={x + n + 0.5} cy={y + n + 0.5} r={radii[d]} fill={mono || `url(#${id})`} />);
  }
  return (
    <svg className={`orb ${animate ? 'orb-live' : ''}`} viewBox={`0 0 ${2 * n + 1} ${2 * n + 1}`} width={size} height={size} aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#C2508A" /><stop offset=".5" stopColor="#8B4FC4" /><stop offset="1" stopColor="#4E3A9E" /></linearGradient></defs>
      {dots}
    </svg>
  );
}
