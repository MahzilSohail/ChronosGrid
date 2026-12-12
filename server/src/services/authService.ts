import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { query, withTransaction } from '../config/db.js';
import { env } from '../config/env.js';

export type UserRole = 'User' | 'Admin';

export interface AuthContext {
  userId: string;
  tenantId: string;
  email: string;
  name: string;
  role: UserRole;
  tenantStatus: 'active' | 'suspended';
  tenantMaxConcurrency: number;
  tenantRateLimit: number;
  apiKeyId?: string;
  apiKeyRateLimit?: number;
}

export interface JwtPayload {
  sub: string;
  tenantId: string;
  role: UserRole;
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) +
    '-' +
    crypto.randomBytes(3).toString('hex')
  );
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function signJwt(payload: JwtPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: '24h' });
}

export function verifyJwt(token: string): JwtPayload {
  return jwt.verify(token, env.JWT_SECRET) as JwtPayload;
}

/**
 * Registers a user and creates their tenant workspace (or joins an existing tenant if specified).
 * The very first user in the system automatically receives the Admin role if requested or if no Admin exists.
 */
export async function registerUser(input: {
  email: string;
  password: string;
  name: string;
  workspaceName: string;
  role?: UserRole;
}): Promise<{
  token: string;
  user: { id: string; email: string; name: string; role: UserRole; tenantId: string; tenantName: string };
}> {
  const passwordHash = await bcrypt.hash(input.password, 12);

  return withTransaction(async (client) => {
    const existing = await client.query('SELECT id FROM users WHERE email = $1', [
      input.email.toLowerCase(),
    ]);
    if (existing.rowCount && existing.rowCount > 0) {
      throw Object.assign(new Error('Email is already registered'), { statusCode: 409 });
    }

    // Check if any admin exists yet; first user can be Admin, otherwise respect role only if first
    const adminCount = await client.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM users WHERE role = 'Admin'",
    );
    const hasAdmin = Number(adminCount.rows[0]?.count || '0') > 0;
    const assignedRole: UserRole = !hasAdmin ? 'Admin' : input.role === 'Admin' ? 'User' : 'User';

    const tenantRes = await client.query<{ id: string; name: string }>(
      `INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id, name`,
      [input.workspaceName.trim(), slugify(input.workspaceName)],
    );
    const tenant = tenantRes.rows[0];

    const userRes = await client.query<{
      id: string;
      email: string;
      name: string;
      role: UserRole;
      tenant_id: string;
    }>(
      `INSERT INTO users (tenant_id, email, password_hash, name, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, email, name, role, tenant_id`,
      [tenant.id, input.email.toLowerCase(), passwordHash, input.name.trim(), assignedRole],
    );
    const user = userRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs (tenant_id, actor_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'user.register', 'user', $3, $4)`,
      [tenant.id, user.id, user.id, JSON.stringify({ role: assignedRole })],
    );

    const token = signJwt({ sub: user.id, tenantId: tenant.id, role: user.role });
    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        tenantId: tenant.id,
        tenantName: tenant.name,
      },
    };
  });
}

export async function loginUser(
  email: string,
  password: string,
): Promise<{
  token: string;
  user: { id: string; email: string; name: string; role: UserRole; tenantId: string; tenantName: string };
}> {
  const res = await query<{
    id: string;
    email: string;
    password_hash: string;
    name: string;
    role: UserRole;
    tenant_id: string;
    tenant_name: string;
    tenant_status: 'active' | 'suspended';
  }>(
    `SELECT u.id, u.email, u.password_hash, u.name, u.role, u.tenant_id,
            t.name AS tenant_name, t.status AS tenant_status
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     WHERE u.email = $1`,
    [email.toLowerCase()],
  );

  const user = res.rows[0];
  if (!user) {
    throw Object.assign(new Error('Invalid email or password'), { statusCode: 401 });
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    throw Object.assign(new Error('Invalid email or password'), { statusCode: 401 });
  }

  if (user.tenant_status === 'suspended' && user.role !== 'Admin') {
    throw Object.assign(new Error('Workspace is suspended. Contact an administrator.'), {
      statusCode: 403,
    });
  }

  const token = signJwt({ sub: user.id, tenantId: user.tenant_id, role: user.role });
  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      tenantId: user.tenant_id,
      tenantName: user.tenant_name,
    },
  };
}

export async function getUserAuthContext(userId: string): Promise<AuthContext | null> {
  const res = await query<{
    id: string;
    tenant_id: string;
    email: string;
    name: string;
    role: UserRole;
    tenant_status: 'active' | 'suspended';
    max_concurrency: number;
    rate_limit_per_min: number;
  }>(
    `SELECT u.id, u.tenant_id, u.email, u.name, u.role,
            t.status AS tenant_status, t.max_concurrency, t.rate_limit_per_min
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     WHERE u.id = $1`,
    [userId],
  );
  const row = res.rows[0];
  if (!row) return null;

  return {
    userId: row.id,
    tenantId: row.tenant_id,
    email: row.email,
    name: row.name,
    role: row.role,
    tenantStatus: row.tenant_status,
    tenantMaxConcurrency: row.max_concurrency,
    tenantRateLimit: row.rate_limit_per_min,
  };
}

export async function createApiKey(input: {
  tenantId: string;
  userId: string;
  name: string;
  rateLimitPerMin?: number;
}): Promise<{ id: string; name: string; keyPrefix: string; rawKey: string; rateLimitPerMin: number; createdAt: string }> {
  const rawSecret = crypto.randomBytes(24).toString('hex');
  const rawKey = `djs_live_${rawSecret}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = hashApiKey(rawKey);
  const id = uuidv4();

  const res = await query<{
    id: string;
    name: string;
    key_prefix: string;
    rate_limit_per_min: number;
    created_at: string;
  }>(
    `INSERT INTO api_keys (id, tenant_id, user_id, name, key_prefix, key_hash, rate_limit_per_min)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, name, key_prefix, rate_limit_per_min, created_at`,
    [id, input.tenantId, input.userId, input.name.trim(), keyPrefix, keyHash, input.rateLimitPerMin || 60],
  );

  const row = res.rows[0];
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    rawKey,
    rateLimitPerMin: row.rate_limit_per_min,
    createdAt: row.created_at,
  };
}

export async function resolveApiKeyContext(rawKey: string): Promise<AuthContext | null> {
  const keyHash = hashApiKey(rawKey);
  const res = await query<{
    api_key_id: string;
    api_key_rate_limit: number;
    user_id: string;
    tenant_id: string;
    email: string;
    name: string;
    role: UserRole;
    tenant_status: 'active' | 'suspended';
    max_concurrency: number;
    rate_limit_per_min: number;
  }>(
    `SELECT k.id AS api_key_id, k.rate_limit_per_min AS api_key_rate_limit,
            u.id AS user_id, u.tenant_id, u.email, u.name, u.role,
            t.status AS tenant_status, t.max_concurrency, t.rate_limit_per_min
     FROM api_keys k
     JOIN users u ON u.id = k.user_id
     JOIN tenants t ON t.id = k.tenant_id
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL`,
    [keyHash],
  );

  const row = res.rows[0];
  if (!row) return null;

  // Update last_used_at asynchronously without blocking request
  query('UPDATE api_keys SET last_used_at = NOW() WHERE id = $1', [row.api_key_id]).catch(() => {});

  return {
    userId: row.user_id,
    tenantId: row.tenant_id,
    email: row.email,
    name: row.name,
    role: row.role,
    tenantStatus: row.tenant_status,
    tenantMaxConcurrency: row.max_concurrency,
    tenantRateLimit: row.rate_limit_per_min,
    apiKeyId: row.api_key_id,
    apiKeyRateLimit: row.api_key_rate_limit,
  };
}
