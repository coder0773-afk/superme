// Runs before every API test file (vitest.config.ts setupFiles): stop before any test can reset a real store (SM-029).
import { assertTestTargets } from './test-env-guard';

assertTestTargets();
