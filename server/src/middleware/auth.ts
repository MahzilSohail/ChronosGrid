import { Request, Response, NextFunction } from 'express';
import {
  AuthContext,
  getUserAuthContext,
  resolveApiKeyContext,
  verifyJwt,
} from '../services/authService.js';
import { checkSlidingWindowLimit } from '../services/rateLimiter.js';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const apiKeyHeader = req.header('x-api-key');
    const authHeader = req.header('authorization');
    const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;

    let ctx: AuthContext | null = null;

    if (apiKeyHeader) {
      ctx = await resolveApiKeyContext(apiKeyHeader.trim());
    } else if (authHeader?.startsWith('Bearer ')) {
      const payload = verifyJwt(authHeader.slice(7).trim());
      ctx = await getUserAuthContext(payload.sub);
    } else if (queryToken) {
      const payload = verifyJwt(queryToken.trim());
      ctx = await getUserAuthContext(payload.sub);
    }

    if (!ctx) {
      res.status(401).json({ error: 'Unauthorized: invalid or missing credentials' });
      return;
    }

    if (ctx.tenantStatus === 'suspended' && ctx.role !== 'Admin') {
      res.status(403).json({ error: 'Tenant workspace is suspended' });
      return;
    }

    // Enforce per-tenant rate limit
    const tenantLimit = await checkSlidingWindowLimit(
      `ratelimit:tenant:${ctx.tenantId}`,
      ctx.tenantRateLimit,
    );
    res.setHeader('X-RateLimit-Limit', String(tenantLimit.limit));
    res.setHeader('X-RateLimit-Remaining', String(tenantLimit.remaining));

    if (!tenantLimit.allowed) {
      res.status(429).json({
        error: 'Tenant rate limit exceeded',
        retryAfterMs: Math.max(1000, tenantLimit.resetAtMs - Date.now()),
      });
      return;
    }

    // Enforce per-API-key rate limit if authenticated via API key
    if (ctx.apiKeyId && ctx.apiKeyRateLimit) {
      const keyLimit = await checkSlidingWindowLimit(
        `ratelimit:apikey:${ctx.apiKeyId}`,
        ctx.apiKeyRateLimit,
      );
      if (!keyLimit.allowed) {
        res.status(429).json({
          error: 'API key rate limit exceeded',
          retryAfterMs: Math.max(1000, keyLimit.resetAtMs - Date.now()),
        });
        return;
      }
    }

    req.auth = ctx;
    next();
  } catch (err) {
    res.status(401).json({ error: 'Unauthorized: invalid token' });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'Admin') {
    res.status(403).json({ error: 'Forbidden: Admin role required' });
    return;
  }
  next();
}
