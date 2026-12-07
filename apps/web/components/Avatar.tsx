import { hash, initials } from '@superme/shared';

const AV = [['#E9E4F7', '#4B3B8F'], ['#F6E2E2', '#8C3434'], ['#E1EBF4', '#2D4E6E'], ['#F4EADB', '#7A5A25'], ['#E0EFE7', '#24624A'], ['#ECE7E1', '#5A4B3C']] as const;

export function Avatar({ name, seed, photo, size = 48 }: { name: string; seed?: string; photo?: string; size?: number }) {
  const [bg, fg] = AV[hash(seed || name || '?') % AV.length]!;
  // next/image would make the server fetch user-supplied photo URLs (an SSRF path) and needs every host allow-listed.
  // eslint-disable-next-line @next/next/no-img-element
  if (photo) return <span className="avatar" style={{ width: size, height: size }}><img src={photo} alt="" width={size} height={size} /></span>;
  return <span className="avatar" style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.38) }} aria-hidden="true">{initials(name)}</span>;
}
