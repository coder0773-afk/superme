/**
 * ECS container health check for the worker (SM-013): `node dist/healthcheck-worker.js`.
 * Exit 0 when the worker's heartbeat is recent, 1 otherwise. Reads one file; loads no config and opens no connection.
 */
import { isAlive } from './jobs/heartbeat.js';

process.exit(isAlive() ? 0 : 1);
