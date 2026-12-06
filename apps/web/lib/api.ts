'use client';
import type { DraftDto, MeDto } from '@superme/shared';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public field?: string, public retryAfter?: number) { super(message); }
}

/** Browser-side API client. Requests go through the web origin (/api/v1) so cookies stay first-party. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/v1${path}`, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store'
    });
  } catch {
    throw new ApiError(0, 'network', 'You seem to be offline. Check your connection and try again.');
  }
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) {
    const e = data?.error ?? {};
    throw new ApiError(r.status, e.code ?? 'error', e.message ?? 'Something went wrong. Please try again.', e.field, e.retryAfter);
  }
  return data as T;
}

export const getMe = () => api<MeDto>('/me').catch((e: ApiError) => { if (e.status === 401) return { user: null, profile: null } as MeDto; throw e; });
export const getDraft = (id: string) => api<DraftDto>(`/drafts/${id}`);
