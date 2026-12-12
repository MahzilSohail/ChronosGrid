import { v4 as uuidv4 } from 'uuid';
import { pool, query } from '../config/db.js';
import { redis } from '../config/redis.js';
import { runMigrations } from '../data/migrate.js';
import { DistributedScheduler } from '../jobs/scheduler.js';

const TOTAL_JOBS = Number(process.env.LOAD_TEST_JOBS || 10_000);
const BATCH_INSERT_SIZE = 500;

/**
 * Load test: inserts 10,000 due jobs across 5 tenants, runs two competing
 * DistributedScheduler instances to verify leader election + zero duplicate runs,
 * and measures scheduling throughput.
 */
async function runLoadTest(): Promise<void> {
  await runMigrations();

  console.log(`[loadTest] Creating 5 test tenants and ${TOTAL_JOBS} due jobs...`);
  const tenantIds: string[] = [];
  for (let i = 0; i < 5; i++) {
    const res = await query<{ id: string }>(
      `INSERT INTO tenants (name, slug, max_concurrency)
       VALUES ($1, $2, 25)
       RETURNING id`,
      [`LoadTest Tenant ${i}`, `loadtest-${Date.now()}-${i}`],
    );
    tenantIds.push(res.rows[0].id);
  }

  const insertStart = Date.now();
  const payloadStr = JSON.stringify({ kind: 'compute', steps: 1, stepDelayMs: 5 });
  const nowIso = new Date().toISOString();

  for (let offset = 0; offset < TOTAL_JOBS; offset += BATCH_INSERT_SIZE) {
    const values: unknown[] = [];
    const placeholders: string[] = [];
    const count = Math.min(BATCH_INSERT_SIZE, TOTAL_JOBS - offset);

    for (let j = 0; j < count; j++) {
      const idx = offset + j;
      const base = j * 5;
      const tenantId = tenantIds[idx % tenantIds.length];
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, 'one_off', $${base + 4}, $${base + 5}, 'active', NOW())`,
      );
      values.push(uuidv4(), tenantId, `load-job-${idx}`, nowIso, payloadStr);
    }

    await query(
      `INSERT INTO jobs (id, tenant_id, name, type, schedule, payload, status, next_run_at)
       VALUES ${placeholders.join(', ')}`,
      values,
    );
  }
  console.log(`[loadTest] Inserted ${TOTAL_JOBS} jobs in ${Date.now() - insertStart}ms`);

  const schedulerA = new DistributedScheduler('loadtest-node-1', 50, 500);
  const schedulerB = new DistributedScheduler('loadtest-node-2', 50, 500);

  let scheduledTotal = 0;
  const schedStart = Date.now();

  while (scheduledTotal < TOTAL_JOBS) {
    const [a, b] = await Promise.all([schedulerA.tick(), schedulerB.tick()]);
    scheduledTotal += a + b;
    if (a + b === 0) {
      // Check remaining due jobs in DB
      const rem = await query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM jobs WHERE tenant_id = ANY($1) AND status = 'active'`,
        [tenantIds],
      );
      if (Number(rem.rows[0].count) === 0) break;
    }
  }

  const schedDurationMs = Date.now() - schedStart;
  const throughput = Math.round((scheduledTotal / Math.max(1, schedDurationMs)) * 1000);

  // Verify zero duplicate executions per job
  const dupRes = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM (
       SELECT job_id FROM job_executions WHERE tenant_id = ANY($1) GROUP BY job_id HAVING COUNT(*) > 1
     ) dups`,
    [tenantIds],
  );
  const duplicates = Number(dupRes.rows[0].count);

  console.log('--- LOAD TEST REPORT ---');
  console.log(`Jobs Scheduled: ${scheduledTotal} / ${TOTAL_JOBS}`);
  console.log(`Total Time:     ${schedDurationMs} ms`);
  console.log(`Throughput:     ${throughput} jobs/sec`);
  console.log(`Duplicates:     ${duplicates}`);

  // Cleanup test data
  await query(`DELETE FROM tenants WHERE id = ANY($1)`, [tenantIds]);
  await schedulerA.stop();
  await schedulerB.stop();
  await redis.quit();
  await pool.end();
}

runLoadTest().catch((err) => {
  console.error('[loadTest] Failed:', err);
  process.exit(1);
});
