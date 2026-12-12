import { apiFetch, clearToken, setToken } from '../config/api';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'User' | 'Admin';
  tenantId: string;
  tenantName?: string;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  rate_limit_per_min: number;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export async function login(email: string, password: string): Promise<AuthUser> {
  const data = await apiFetch<{ token: string; user: AuthUser }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setToken(data.token);
  localStorage.setItem('djs_user', JSON.stringify(data.user));
  return data.user;
}

export async function register(input: {
  email: string;
  password: string;
  name: string;
  workspaceName: string;
}): Promise<AuthUser> {
  const data = await apiFetch<{ token: string; user: AuthUser }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setToken(data.token);
  localStorage.setItem('djs_user', JSON.stringify(data.user));
  return data.user;
}

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem('djs_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export function logout(): void {
  clearToken();
}

export async function fetchApiKeys(): Promise<ApiKeyItem[]> {
  const data = await apiFetch<{ apiKeys: ApiKeyItem[] }>('/auth/api-keys');
  return data.apiKeys;
}

export async function createApiKey(name: string, rateLimitPerMin = 60) {
  return apiFetch<{
    apiKey: { id: string; name: string; keyPrefix: string; rawKey: string; rateLimitPerMin: number };
  }>('/auth/api-keys', {
    method: 'POST',
    body: JSON.stringify({ name, rateLimitPerMin }),
  });
}

export async function revokeApiKey(id: string): Promise<void> {
  await apiFetch(`/auth/api-keys/${id}`, { method: 'DELETE' });
}
