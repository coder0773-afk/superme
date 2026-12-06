import { revalidatePath, revalidateTag } from 'next/cache';
import { timingSafeEqual } from 'node:crypto';

/** Called by the worker after a publish, privacy change or deletion. Purges cached pages immediately. */
export async function POST(req: Request) {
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
