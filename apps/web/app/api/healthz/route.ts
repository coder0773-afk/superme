/**
 * Liveness of this web task, for the ALB target group (SM-012). Answers from this process alone: no API, database
 * or Redis call. A data-tier blip must not make the ALB replace every web task, because cached public profiles
 * keep serving without them. Deep readiness stays at /api/v1/health (the API's own check).
 */
export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

export function GET() {
  return Response.json({ ok: true }, { headers });
}

export function HEAD() {
  return new Response(null, { headers });
}
