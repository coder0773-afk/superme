import Anthropic from '@anthropic-ai/sdk';
import {
  DRAFT_JSON_SCHEMA, draftUserPrompt, Focus, localDraft, ProfileContent, PROMPT_VERSION, refineUserPrompt, sanitizeDraft, SYSTEM_PROMPT
} from '@superme/shared';
import type { AiBudget } from './ai-budget.js';

export interface DraftResult {
  content: ProfileContent;
  model: string;
  promptVersion: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs: number;
}

export class AiUnavailableError extends Error {}

/**
 * The only place that talks to a model. Prompts, model choice and cost logging live here,
 * so the provider can be swapped without touching the rest of the app.
 * With no API key it falls back to the rule-based drafter (dev, CI, outages).
 */
export class AiGateway {
  private readonly client: Anthropic | null;
  constructor(
    private readonly opts: { apiKey: string; model: string; timeoutMs: number },
    private readonly deps: { budget?: AiBudget; fetch?: typeof fetch } = {}
  ) {
    // No SDK retries (SM-005): the queue retries a failed job once, so one draft costs at most 2 model calls.
    this.client = opts.apiKey
      ? new Anthropic({ apiKey: opts.apiKey, timeout: opts.timeoutMs, maxRetries: 0, ...(deps.fetch ? { fetch: deps.fetch } : {}) })
      : null;
  }

  get mode(): 'anthropic' | 'local' { return this.client ? 'anthropic' : 'local'; }

  /** True when a paid call may be made now: a client exists and the global daily budget has room. */
  private async allowed(): Promise<boolean> {
    if (!this.client) return false;
    return this.deps.budget ? this.deps.budget.take() : true;
  }

  async draft(story: string, focus: Focus, base?: Partial<ProfileContent>): Promise<DraftResult> {
    const t0 = Date.now();
    if (!(await this.allowed())) return { content: localDraft(story, base), model: this.localModel(), promptVersion: PROMPT_VERSION, latencyMs: Date.now() - t0 };
    return this.call(draftUserPrompt(story, focus), base, t0);
  }

  async refine(story: string, current: ProfileContent, instruction: string, focus: Focus): Promise<DraftResult> {
    const t0 = Date.now();
    if (!(await this.allowed())) return { content: localRefine(current, instruction), model: this.localModel(), promptVersion: PROMPT_VERSION, latencyMs: Date.now() - t0 };
    return this.call(refineUserPrompt(story, current, instruction, focus), current, t0);
  }

  /** Recorded on the draft, so the fallback rate is measurable: no key configured vs budget reached. */
  private localModel() { return this.client ? 'local-rules-budget' : 'local-rules'; }

  private async call(user: string, base: Partial<ProfileContent> | undefined, t0: number): Promise<DraftResult> {
    const msg = await this.client!.messages.create({
      model: this.opts.model,
      max_tokens: 2000,
      system: SYSTEM_PROMPT,
      tools: [{ name: 'save_profile', description: 'Save the structured profile.', input_schema: DRAFT_JSON_SCHEMA as unknown as Anthropic.Tool.InputSchema }],
      tool_choice: { type: 'tool', name: 'save_profile' },
      messages: [{ role: 'user', content: user }]
    });
    const block = msg.content.find((b) => b.type === 'tool_use');
    if (!block || block.type !== 'tool_use') throw new AiUnavailableError('Model returned no profile');
    return {
      content: sanitizeDraft(block.input, base),
      model: msg.model,
      promptVersion: PROMPT_VERSION,
      inputTokens: msg.usage?.input_tokens,
      outputTokens: msg.usage?.output_tokens,
      latencyMs: Date.now() - t0
    };
  }
}

/** Small deterministic edits so "refine" still does something without a model. */
export function localRefine(current: ProfileContent, instruction: string): ProfileContent {
  const p: ProfileContent = JSON.parse(JSON.stringify(current));
  const i = instruction.toLowerCase();
  if (/short|punch|concise/.test(i)) {
    p.headline = p.headline.split(/[,—–-]/)[0]!.trim().slice(0, 70);
    p.about = (p.about.match(/^[^.!?]+[.!?]/) || [p.about])[0]!.trim();
  }
  if (/professional|formal/.test(i)) p.about = p.about.replace(/!+/g, '.');
  if (/open to/.test(i) && p.openTo.length) p.headline = `${p.headline.replace(/\.$/, '')} · Open to ${p.openTo[0]!.toLowerCase()}`.slice(0, 120);
  return p;
}
