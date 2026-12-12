import type { Redis } from 'ioredis';
import { schedulerIsLeaderGauge } from '../services/metricsService.js';

const LEADER_KEY = 'scheduler:leader';

const RENEW_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

/**
 * Distributed leader election backed by Redis lease locks.
 * Only one scheduler node holds the lease at any time; if it crashes,
 * the lease expires after `ttlMs` and a standby node takes over.
 */
export class LeaderElection {
  private isLeader = false;

  constructor(
    private readonly redis: Redis,
    private readonly nodeId: string,
    private readonly ttlMs: number = 10000,
    private readonly lockKey: string = LEADER_KEY,
  ) {}

  async tryAcquireOrRenew(): Promise<boolean> {
    if (this.isLeader) {
      const renewed = await this.redis.eval(
        RENEW_SCRIPT,
        1,
        this.lockKey,
        this.nodeId,
        String(this.ttlMs),
      );
      this.isLeader = Number(renewed) === 1;
      if (this.isLeader) {
        schedulerIsLeaderGauge.set({ node_id: this.nodeId }, 1);
        return true;
      }
    }

    const acquired = await this.redis.set(
      this.lockKey,
      this.nodeId,
      'PX',
      this.ttlMs,
      'NX',
    );
    this.isLeader = acquired === 'OK';
    schedulerIsLeaderGauge.set({ node_id: this.nodeId }, this.isLeader ? 1 : 0);
    return this.isLeader;
  }

  async release(): Promise<void> {
    if (!this.isLeader) return;
    await this.redis.eval(RELEASE_SCRIPT, 1, this.lockKey, this.nodeId);
    this.isLeader = false;
    schedulerIsLeaderGauge.set({ node_id: this.nodeId }, 0);
  }

  getIsLeader(): boolean {
    return this.isLeader;
  }

  async getCurrentLeader(): Promise<string | null> {
    return this.redis.get(this.lockKey);
  }
}
