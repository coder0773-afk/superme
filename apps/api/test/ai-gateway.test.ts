/**
 * SM-005 regression: bounded provider calls and a global daily budget in the AI gateway.
 * The provider is replaced by a fake `fetch`, so no network or API key is used. Budget tests need Redis only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';

const { AiGateway } = await import('../src/ai/ai-gateway.js');
const { RedisAiBudget } = await import('../src/ai/ai-budget.js');

const STORY = 'Hi, I’m Clara Novak, a product designer in Prague. I design banking apps and love pottery and trail running.';
const OPTS = { apiKey: 'test-key-not-real', model: 'claude-haiku-5-5', timeoutMs: 5000 };

/** A fake Anthropic endpoint: answers each request with the next status in `statuses`, counting calls. */
function fakeProvider(statuses: number[]) {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: string | URL | Request) => {
    calls.push(String(input instanceof Request ? input.url : input));
    const status = statuses[Math.min(calls.length - 1, statuses.length - 1)]!;
    const body = status === 200
      ? { id: 'msg_1', type: 'message', role: 'assistant', model: OPTS.model, stop_reason: 'tool_use', stop_sequence: null,
          content: [{ type: 'tool_use', id: 'tu_1', name: 'save_profile', input: { name: 'Clara Novak', headline: 'Product designer in Prague', about: 'Designs banking apps.', location: 'Prague' } }],
          usage: { input_tokens: 120, output_tokens: 80 } }
      : { type: 'error', error: { type: status === 529 ? 'overloaded_error' : 'api_error', message: 'nope' } };
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

const fixedBudget = (allow: boolean) => ({ take: vi.fn(async () => allow) });

describe('AI gateway call bounds (SM-005)', () => {
  it('makes exactly one provider request per attempt: no SDK retries on overload or server errors', async () => {
    for (const status of [529, 500, 429]) {
      const p = fakeProvider([status, 200]);
      const ai = new AiGateway(OPTS, { fetch: p.fetch });
      await expect(ai.draft(STORY, 'both')).rejects.toThrow();
      expect(p.calls, `status ${status}`).toHaveLength(1);
    }
  });

  it('a successful call is validated and sanitised, and counted against the budget once', async () => {
    const p = fakeProvider([200]);
    const budget = fixedBudget(true);
    const r = await new AiGateway(OPTS, { fetch: p.fetch, budget }).draft(STORY, 'both');
    expect(p.calls).toHaveLength(1);
    expect(budget.take).toHaveBeenCalledTimes(1);
    expect(r.content.name).toBe('Clara Novak');
    expect(r.model).toBe(OPTS.model);
    expect(r.inputTokens).toBe(120);
  });

  it('when the budget is exhausted, drafts and refinements use the offline drafter and never call the provider', async () => {
    const p = fakeProvider([200]);
    const ai = new AiGateway(OPTS, { fetch: p.fetch, budget: fixedBudget(false) });
    const d = await ai.draft(STORY, 'both');
    expect(d.model).toBe('local-rules-budget');
    expect(d.content.name).toBeTruthy();
    const r = await ai.refine(STORY, d.content, 'make it shorter', 'both');
    expect(r.model).toBe('local-rules-budget');
    expect(p.calls).toHaveLength(0);
  });

  it('with no API key the offline drafter is used and no budget is spent', async () => {
    const budget = fixedBudget(true);
    const r = await new AiGateway({ ...OPTS, apiKey: '' }, { budget }).draft(STORY, 'both');
    expect(r.model).toBe('local-rules');
    expect(budget.take).not.toHaveBeenCalled();
  });
});

describe('RedisAiBudget (SM-005)', () => {
  const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/12';
  let redis: Redis;
  beforeAll(async () => { redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 }); await redis.flushdb(); });
  afterAll(async () => { await redis?.quit(); });

  it('allows exactly `limit` calls per UTC day across instances, then refuses, and alerts once', async () => {
    const day = () => new Date('2026-12-06T10:00:00Z');
    const a = new RedisAiBudget(redis, 3, day);
    const b = new RedisAiBudget(redis, 3, day); // a second worker task
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).take()));
    expect(results.filter(Boolean)).toHaveLength(3);
    const alerts = err.mock.calls.filter(([m]) => String(m).includes('ai.budget_exhausted'));
    expect(alerts).toHaveLength(1);
    err.mockRestore();
    expect(await redis.ttl('ai:budget:2026-12-06')).toBeGreaterThan(86400);
  });

  it('resets on the next UTC day', async () => {
    let now = new Date('2026-12-07T23:59:59Z');
    const bud = new RedisAiBudget(redis, 1, () => now);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await bud.take()).toBe(true);
    expect(await bud.take()).toBe(false);
    now = new Date('2026-12-08T00:00:01Z');
    expect(await bud.take()).toBe(true);
    quiet.mockRestore();
  });

  it('fails closed (no paid call) when Redis cannot answer', async () => {
    const broken = { multi: () => ({ incr: () => ({ expire: () => ({ exec: () => Promise.reject(new Error('ECONNREFUSED')) }) }) }) };
    const hanging = { multi: () => ({ incr: () => ({ expire: () => ({ exec: () => new Promise(() => {}) }) }) }) };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await new RedisAiBudget(broken as never, 100).take()).toBe(false);
    expect(await new RedisAiBudget(hanging as never, 100).take()).toBe(false); // times out after 2 s
    expect(quiet.mock.calls.some(([m]) => String(m).includes('ai.budget_unavailable'))).toBe(true);
    quiet.mockRestore();
  });
});
