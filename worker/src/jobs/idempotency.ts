import type { Redis } from 'ioredis';

/**
 * Ensures idempotent execution by acquiring an exclusive Redis lease per `execution_id`
 * and checking whether the execution has already completed.
 */
export class IdempotencyGuard {
  constructor(private readonly redis: Redis) {}

  async tryClaimExecution(executionId: string, workerId: string, ttlMs: number): Promise<boolean> {
    const done = await this.redis.get(`exec:done:${executionId}`);
    if (done === '1') {
      return false;
    }
    const claimed = await this.redis.set(
      `exec:lock:${executionId}`,
      workerId,
      'PX',
      Math.max(ttlMs + 10_000, 30_000),
      'NX',
    );
    return claimed === 'OK';
  }

  async markDone(executionId: string): Promise<void> {
    await this.redis.set(`exec:done:${executionId}`, '1', 'EX', 86_400);
    await this.redis.del(`exec:lock:${executionId}`);
  }

  async releaseClaim(executionId: string): Promise<void> {
    await this.redis.del(`exec:lock:${executionId}`);
  }
}
