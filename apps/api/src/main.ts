import { config, requireProcessSecrets } from './config.js';
import { createApp } from './app.js';
import { initSentry } from './sentry.js';

requireProcessSecrets('api');
await initSentry('api');
const app = await createApp();
await app.listen({ port: config().API_PORT, host: '0.0.0.0' });
console.log(`api listening on :${config().API_PORT}`);
