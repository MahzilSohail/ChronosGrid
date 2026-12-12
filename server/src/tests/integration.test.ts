import { describe, expect, it } from 'vitest';
import { checkDbHealth } from '../config/db.js';
import { checkRedisHealth, redis } from '../config/redis.js';
import { FairQueue } from '../queues/fairQueue.js';

const hasInfra = process.env.RUN_INTEGRATION_TESTS === 'true';

describe.skipIf(!hasInfra)('End-to-End Integration (Postgres + Redis)', () => {
  it('connects to Postgres and Redis and enqueues fairly', async () => {
    const [dbOk, redisOk] = await Promise.all([checkDbHealth(), checkRedisHealth()]);
    expect(dbOk).toBe(true);
    expect(redisOk).toBe(true);

    const queue = new FairQueue(redis);
    await queue.enqueue({
      executionId: `int-test-${Date.now()}`,
      jobId: '00000000-0000-0000-0000-000000000001',
      tenantId: '00000000-0000-0000-0000-000000000002',
      name: 'integration-smoke',
      type: 'one_off',
      payload: { kind: 'compute', steps: 1, stepDelayMs: 10 },
      timeoutMs: 5000,
      maxRetries: 1,
      attempt: 1,
      concurrencyLimit: 5,
      tenantMaxConcurrency: 10,
      scheduledAt: new Date().toISOString(),
    });

    const depth = await queue.getQueueDepth();
    expect(depth.total).toBeGreaterThanOrEqual(1);
  });
});
