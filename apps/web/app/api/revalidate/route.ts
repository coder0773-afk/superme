import { revalidatePath, revalidateTag } from 'next/cache';
import { timingSafeEqual } from 'node:crypto';

/**
 * CloudFront adds this header to every request it forwards to the origin (infra/terraform/edge.tf). The worker calls
 * this route over Service Connect (WEB_INTERNAL_URL), which never carries it. So its presence means the request came
 * from the internet (SM-023).
 */
const EDGE_HEADER = 'x-origin-verify';

/** Called by the worker after a publish, privacy change or deletion. Purges cached pages immediately. */
export async function POST(req: Request) {
  // Internal only (SM-023): refused from the internet even with the right secret. 404, so the route is not advertised.
  // The WAF blocks the path too; this holds if that rule is ever missing.
  if (req.headers.has(EDGE_HEADER)) return Response.json({ error: 'not_found' }, { status: 404 });
  const secret = process.env.REVALIDATE_SECRET ?? '';
  const got = req.headers.get('x-revalidate-secret') ?? '';
  const ok = secret.length > 0 && got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret));
  if (!ok) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { tags?: unknown; paths?: unknown };
  const tags = Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === 'string' && /^[a-z0-9:-]{1,60}$/.test(t)).slice(0, 50) : [];
  const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === 'string' && /^\/[a-z0-9-]{3,30}$/.test(p)).slice(0, 50) : [];
  for (const t of tags) revalidateTag(t, { expire: 0 });
  for (const p of paths) revalidatePath(p);
  return Response.json({ ok: true, tags: tags.length, paths: paths.length });
}
