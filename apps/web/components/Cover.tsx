import { coverSvg } from '@superme/shared';

/** Deterministic generated cover. The SVG string comes from our own code, never from user input. */
export function Cover({ id, seed, className = 'pf-cover' }: { id: string; seed: number; className?: string }) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: coverSvg(id, seed, 'cv' + (Math.abs(seed) % 9999)) }} />;
}
