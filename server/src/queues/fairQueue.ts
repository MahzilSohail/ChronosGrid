import type { Redis } from 'ioredis';
import { queueDepthGauge } from '../services/metricsService.js';

export interface QueuedJobMessage {
  executionId: string;
  jobId: string;
  tenantId: string;
  name: string;
  type: 'cron' | 'interval' | 'one_off';
  payload: Record<string, unknown>;
  timeoutMs: number;
  maxRetries: number;
  attempt: number;
  concurrencyLimit: number;
  tenantMaxConcurrency: number;
  scheduledAt: string;
  traceContext?: Record<string, string>;
}

const ENQUEUE_FAIR_SCRIPT = `
local tenantQueue = KEYS[1]
local activeSet = KEYS[2]
local activeRing = KEYS[3]
local tenantId = ARGV[1]
local payload = ARGV[2]

redis.call("RPUSH", tenantQueue, payload)
local added = redis.call("SADD", activeSet, tenantId)
if added == 1 then
  redis.call("RPUSH", activeRing, tenantId)
end
return redis.call("LLEN", tenantQueue)
`;

export const QUEUE_KEYS = {
  activeRing: 'queue:active_tenants',
  activeSet: 'queue:active_tenants:set',
  delayed: 'queue:delayed',
  dlq: 'queue:dlq',
  tenantQueue: (tenantId: string) => `queue:tenant:${tenantId}`,
  cancelChannel: 'jobs:cancel',
  logChannel: (executionId: string) => `logs:exec:${executionId}`,
  globalLogChannel: 'logs:global',
};

/**
 * Multi-tenant fair queue using per-tenant Redis lists and a round-robin tenant ring.
 * Prevents noisy neighbors from starving other tenants' jobs.
 */
export class FairQueue {
  constructor(private readonly redis: Redis) {}

  async enqueue(message: QueuedJobMessage): Promise<void> {
    await this.redis.eval(
      ENQUEUE_FAIR_SCRIPT,
      3,
      QUEUE_KEYS.tenantQueue(message.tenantId),
      QUEUE_KEYS.activeSet,
      QUEUE_KEYS.activeRing,
      message.tenantId,
      JSON.stringify(message),
    );
  }

  async enqueueBatch(messages: QueuedJobMessage[]): Promise<void> {
    if (messages.length === 0) return;
    const pipeline = this.redis.pipeline();
    for (const msg of messages) {
      pipeline.eval(
        ENQUEUE_FAIR_SCRIPT,
        3,
        QUEUE_KEYS.tenantQueue(msg.tenantId),
        QUEUE_KEYS.activeSet,
        QUEUE_KEYS.activeRing,
        msg.tenantId,
        JSON.stringify(msg),
      );
    }
    await pipeline.exec();
  }

  async getQueueDepth(): Promise<{ ready: number; delayed: number; dlq: number; total: number }> {
    const activeTenants = await this.redis.smembers(QUEUE_KEYS.activeSet);
    let ready = 0;
    if (activeTenants.length > 0) {
      const pipeline = this.redis.pipeline();
      for (const tid of activeTenants) {
        pipeline.llen(QUEUE_KEYS.tenantQueue(tid));
      }
      const res = await pipeline.exec();
      ready = (res || []).reduce((acc, [, val]) => acc + Number(val || 0), 0);
    }
    const [delayed, dlq] = await Promise.all([
      this.redis.zcard(QUEUE_KEYS.delayed),
      this.redis.llen(QUEUE_KEYS.dlq),
    ]);
    const total = ready + delayed;
    queueDepthGauge.set(total);
    return { ready, delayed, dlq, total };
  }

  async publishCancellation(executionId: string): Promise<void> {
    await this.redis.publish(QUEUE_KEYS.cancelChannel, executionId);
  }
}
