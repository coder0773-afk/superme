import { defineConfig } from 'vitest/config';
// setupFiles: refuse to run against anything but throwaway test stores, because the suites reset them (SM-029).
export default defineConfig({ test: { include: ['test/**/*.test.ts'], setupFiles: ['test/setup-guard.ts'], testTimeout: 20000, hookTimeout: 30000, fileParallelism: false } });
