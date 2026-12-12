import { describe, expect, it } from 'vitest';
import { LeaderElection } from '../jobs/leaderElection.js';

class MockRedis {
  private store = new Map<string, string>();

  async set(key: string, val: string, _px: string, _ttl: number, nx: string) {
    if (nx === 'NX' && this.store.has(key)) return null;
    this.store.set(key, val);
    return 'OK';
  }

  async get(key: string) {
    return this.store.get(key) ?? null;
  }

  async eval(script: string, _numKeys: number, key: string, nodeId: string) {
    if (script.includes('pexpire')) {
      return this.store.get(key) === nodeId ? 1 : 0;
    }
    if (script.includes('del')) {
      if (this.store.get(key) === nodeId) {
        this.store.delete(key);
        return 1;
      }
      return 0;
    }
    return 0;
  }
}

describe('LeaderElection', () => {
  it('elects a single leader and prevents split-brain', async () => {
    const redis = new MockRedis() as any;
    const nodeA = new LeaderElection(redis, 'scheduler-1', 10000);
    const nodeB = new LeaderElection(redis, 'scheduler-2', 10000);

    expect(await nodeA.tryAcquireOrRenew()).toBe(true);
    expect(await nodeB.tryAcquireOrRenew()).toBe(false);
    expect(await nodeA.getCurrentLeader()).toBe('scheduler-1');

    // Node A renews leadership
    expect(await nodeA.tryAcquireOrRenew()).toBe(true);
    expect(await nodeB.tryAcquireOrRenew()).toBe(false);

    // Node A releases -> Node B takes over
    await nodeA.release();
    expect(await nodeB.tryAcquireOrRenew()).toBe(true);
    expect(await nodeB.getCurrentLeader()).toBe('scheduler-2');
  });
});
