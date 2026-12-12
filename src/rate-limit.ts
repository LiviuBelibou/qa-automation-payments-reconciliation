import type { Options } from 'express-rate-limit';

// One quota across all routes, including health checks and rejected requests.
export const requestLimits = {
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-6',
  legacyHeaders: false,
  message: { error: 'Too many requests' },
} satisfies Partial<Options>;
