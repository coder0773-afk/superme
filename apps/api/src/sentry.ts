import { config } from './config.js';

/** Sentry is optional: set SENTRY_DSN and install @sentry/node in the image to turn it on. */
export async function initSentry(service: string) {
  const dsn = config().SENTRY_DSN;
  if (!dsn) return;
  try {
    const mod = '@sentry/node';
    const Sentry = await import(mod);
    Sentry.init({ dsn, environment: config().NODE_ENV, tracesSampleRate: 0.1, initialScope: { tags: { service } } });
  } catch {
    console.warn('SENTRY_DSN is set but @sentry/node is not installed');
  }
}
