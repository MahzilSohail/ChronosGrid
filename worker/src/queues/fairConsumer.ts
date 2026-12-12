import type { Redis } from 'ioredis';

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

/**
 * Atomically dequeues one job from the round-robin tenant ring while enforcing
 * both per-tenant concurrency caps and per-job concurrency limits.
 * If a tenant or job is at capacity, rotates the tenant to the back of the ring
 * so other tenants are never starved (fair queuing).
 */
const DEQUEUE_FAIR_SCRIPT = `
local activeRing = KEYS[1]
local activeSet = KEYS[2]

local ringLen = redis.call("LLEN", activeRing)
if ringLen == 0 then
  return nil
end

for i = 1, ringLen do
  local tenantId = redis.call("LPOP", activeRing)
  if not tenantId then
    return nil
  end

  local tenantQueue = "queue:tenant:" .. tenantId
  local raw = redis.call("LINDEX", tenantQueue, 0)

  if not raw then
    redis.call("SREM", activeSet, tenantId)
  else
    local msg = cjson.decode(raw)
    local tenantConcKey = "concurrency:tenant:" .. tenantId
    local jobConcKey = "concurrency:job:" .. msg.jobId

    local curTenantConc = tonumber(redis.call("GET", tenantConcKey) or "0")
    local curJobConc = tonumber(redis.call("GET", jobConcKey) or "0")
    local maxTenant = tonumber(msg.tenantMaxConcurrency or 10)
    local maxJob = tonumber(msg.concurrencyLimit or 5)

    if curTenantConc < maxTenant and curJobConc < maxJob then
      redis.call("LPOP", tenantQueue)
      redis.call("INCR", tenantConcKey)
      redis.call("PEXPIRE", tenantConcKey, 3600000)
      redis.call("INCR", jobConcKey)
      redis.call("PEXPIRE", jobConcKey, 3600000)

      if redis.call("LLEN", tenantQueue) > 0 then
        redis.call("RPUSH", activeRing, tenantId)
      else
        redis.call("SREM", activeSet, tenantId)
      end

      return raw
    else
      -- Rotate tenant to back of ring to prevent noisy-neighbor starvation
      redis.call("RPUSH", activeRing, tenantId)
    end
  end
end

return nil
`;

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
return 1
`;

const PROMOTE_DELAYED_SCRIPT = `
local delayedKey = KEYS[1]
local nowMs = tonumber(ARGV[1])
local items = redis.call("ZRANGEBYSCORE", delayedKey, "-inf", nowMs, "LIMIT", 0, 50)
if #items == 0 then
  return {}
end
redis.call("ZREM", delayedKey, unpack(items))
return items
`;

export class FairConsumer {
  constructor(private readonly redis: Redis) {}

  async dequeue(): Promise<QueuedJobMessage | null> {
    const raw = (await this.redis.eval(
      DEQUEUE_FAIR_SCRIPT,
      2,
      'queue:active_tenants',
      'queue:active_tenants:set',
    )) as string | null;

    if (!raw) return null;
    return JSON.parse(raw) as QueuedJobMessage;
  }

  async releaseConcurrency(tenantId: string, jobId: string): Promise<void> {
    const tKey = `concurrency:tenant:${tenantId}`;
    const jKey = `concurrency:job:${jobId}`;
    const pipeline = this.redis.pipeline();
    pipeline.decr(tKey);
    pipeline.decr(jKey);
    const res = await pipeline.exec();
    // Clamp negative values if keys expired
    if (Number(res?.[0]?.[1] ?? 0) < 0) await this.redis.set(tKey, 0);
    if (Number(res?.[1]?.[1] ?? 0) < 0) await this.redis.set(jKey, 0);
  }

  async scheduleRetry(message: QueuedJobMessage, delayMs: number): Promise<void> {
    const runAt = Date.now() + delayMs;
    await this.redis.zadd('queue:delayed', runAt, JSON.stringify(message));
  }

  async pushToDlq(message: QueuedJobMessage, error: string): Promise<void> {
    await this.redis.lpush(
      'queue:dlq',
      JSON.stringify({
        ...message,
        error,
        deadLetteredAt: new Date().toISOString(),
      }),
    );
  }

  async promoteDueRetries(): Promise<number> {
    const items = (await this.redis.eval(
      PROMOTE_DELAYED_SCRIPT,
      1,
      'queue:delayed',
      String(Date.now()),
    )) as string[];

    if (!items || items.length === 0) return 0;

    for (const raw of items) {
      const msg = JSON.parse(raw) as QueuedJobMessage;
      await this.redis.eval(
        ENQUEUE_FAIR_SCRIPT,
        3,
        `queue:tenant:${msg.tenantId}`,
        'queue:active_tenants:set',
        'queue:active_tenants',
        msg.tenantId,
        raw,
      );
    }
    return items.length;
  }
}
