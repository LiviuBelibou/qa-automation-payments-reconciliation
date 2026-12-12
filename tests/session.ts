import { expect, type APIRequestContext } from '@playwright/test';
import { keyName, type Role } from '../src/auth';

export function bearer(token: string) {
  return { Authorization: 'Bearer ' + token };
}

export async function login(request: APIRequestContext, role: Role) {
  const key = process.env[keyName(role)];
  if (!key) throw new Error('Test role key missing');
  const response = await request.post('/sessions', { headers: bearer(key) });
  expect(response.status()).toBe(201);
  const session = await response.json();
  expect(session.role).toBe(role);
  return session.token as string;
}

// Cache sessions per worker and refresh one minute before expiry.
const cache = new Map<Role, { token: string; until: number }>();
export async function asRole(request: APIRequestContext, role: Role) {
  let entry = cache.get(role);
  if (!entry || Date.now() >= entry.until) {
    entry = { token: await login(request, role), until: Date.now() + 840000 };
    cache.set(role, entry);
  }
  return bearer(entry.token);
}
