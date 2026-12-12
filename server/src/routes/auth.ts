import { Router } from 'express';
import { z } from 'zod';
import {
  createApiKey,
  loginUser,
  registerUser,
} from '../services/authService.js';
import { authenticate } from '../middleware/auth.js';
import { query } from '../config/db.js';

const router = Router();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(2).max(120),
  workspaceName: z.string().min(2).max(120),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const apiKeySchema = z.object({
  name: z.string().min(2).max(120),
  rateLimitPerMin: z.number().int().min(1).max(5000).optional(),
});

router.post('/register', async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const result = await registerUser(body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const result = await loginUser(body.email, body.password);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, async (req, res) => {
  res.json({ user: req.auth });
});

router.get('/api-keys', authenticate, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT id, name, key_prefix, rate_limit_per_min, revoked_at, last_used_at, created_at
       FROM api_keys
       WHERE tenant_id = $1
       ORDER BY created_at DESC`,
      [req.auth!.tenantId],
    );
    res.json({ apiKeys: result.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/api-keys', authenticate, async (req, res, next) => {
  try {
    const body = apiKeySchema.parse(req.body);
    const key = await createApiKey({
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      name: body.name,
      rateLimitPerMin: body.rateLimitPerMin,
    });
    res.status(201).json({ apiKey: key });
  } catch (err) {
    next(err);
  }
});

router.delete('/api-keys/:id', authenticate, async (req, res, next) => {
  try {
    const result = await query(
      `UPDATE api_keys SET revoked_at = NOW()
       WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [req.params.id, req.auth!.tenantId],
    );
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'API key not found' });
      return;
    }
    res.json({ revoked: true });
  } catch (err) {
    next(err);
  }
});

export default router;
