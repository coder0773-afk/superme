import { defineConfig } from 'vitest/config';

// Integration tests that run the production build (see test/privacy-cache.test.ts).
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 240_000, fileParallelism: false } });
