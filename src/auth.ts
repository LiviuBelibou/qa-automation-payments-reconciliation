import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';

export const roles = ['sales', 'risk', 'operations'] as const;
export type Role = (typeof roles)[number];
export const keyName = (role: Role) =>
  'PAYMENTS_' + role.toUpperCase() + '_KEY';
export const randomKey = () => randomBytes(32).toString('hex');
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const ttlSeconds = 900;

export function sessions(env: NodeJS.ProcessEnv, now = Date.now) {
  const keys = roles.map((role) => {
    const value = env[keyName(role)];
    if (!value || !/^[a-f0-9]{64}$/.test(value))
      throw new Error('Missing or invalid ' + keyName(role));
    return { role, value };
  });
  if (new Set(keys.map((k) => k.value)).size !== roles.length)
    throw new Error('Use distinct role keys');
  const active = new Map<string, { role: Role; expires: number }>();

  function issue(key: string) {
    if (!/^[a-f0-9]{64}$/.test(key)) return;
    const match = keys.find((k) =>
      timingSafeEqual(Buffer.from(key), Buffer.from(k.value)),
    );
    if (!match) return;
    const time = now();
    for (const [id, s] of active) if (s.expires <= time) active.delete(id);
    const token = randomKey();
    active.set(digest(token), {
      role: match.role,
      expires: time + ttlSeconds * 1000,
    });
    return { token, role: match.role, expiresIn: ttlSeconds };
  }

  function lookup(token: string) {
    const id = digest(token);
    const s = active.get(id);
    if (!s) return;
    if (now() >= s.expires) {
      active.delete(id);
      return;
    }
    return s.role;
  }

  return {
    issue,
    lookup,
    revoke: (token: string) => active.delete(digest(token)),
  };
}

function bearer(header?: string) {
  return /^Bearer ([a-f0-9]{64})$/i.exec(header ?? '')?.[1] ?? '';
}

export function access(env: NodeJS.ProcessEnv) {
  const store = sessions(env);
  const login: RequestHandler = (req, res) => {
    const result = store.issue(bearer(req.get('Authorization')));
    res.set('Cache-Control', 'no-store');
    if (!result) {
      res
        .set('WWW-Authenticate', 'Bearer')
        .status(401)
        .json({ error: 'unauthorized' });
      return;
    }
    res.status(201).json(result);
  };
  const authenticate: RequestHandler = (req, res, next) => {
    const role = store.lookup(bearer(req.get('Authorization')));
    res.set('Cache-Control', 'no-store');
    if (!role) {
      res
        .set('WWW-Authenticate', 'Bearer')
        .status(401)
        .json({ error: 'unauthorized' });
      return;
    }
    res.locals.role = role;
    next();
  };
  const logout: RequestHandler = (req, res) => {
    store.revoke(bearer(req.get('Authorization')));
    res.sendStatus(204);
  };
  return { login, authenticate, logout };
}

export function allow(...permitted: Role[]): RequestHandler {
  return (_req, res, next) => {
    if (!permitted.includes(res.locals.role)) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    next();
  };
}
