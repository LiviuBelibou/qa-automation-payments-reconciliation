import { once } from 'node:events';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { expect, test } from '@playwright/test';
import { requestLimits } from '../src/rate-limit.js';

test.skip(process.env.OFFLINE === '1', 'Requires an HTTP listener');

test('health checks share the API request limit', async ({ request }) => {
  const response = await request.get('/health');
  expect(response.status()).toBe(200);
  expect(response.headers()['ratelimit-limit']).toBe('300');
  expect(Number(response.headers()['ratelimit-remaining'])).toBeLessThan(300);
});

test('excess requests return 429 before the handler runs', async ({
  request,
}) => {
  // Isolate this tiny quota from the main server and other test workers.
  const app = express();
  app.use(rateLimit({ ...requestLimits, limit: 2 }));
  let handled = 0;
  app.use((_req, res) => {
    handled++;
    res.sendStatus(200);
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('No test port');
    const url = 'http://127.0.0.1:' + address.port;
    expect((await request.get(url + '/health')).status()).toBe(200);
    expect((await request.post(url + '/sample')).status()).toBe(200);
    const denied = await request.post(url + '/sample');
    expect(denied.status()).toBe(429);
    expect(await denied.json()).toEqual({ error: 'Too many requests' });
    expect(denied.headers()['ratelimit-remaining']).toBe('0');
    expect(Number(denied.headers()['retry-after'])).toBeGreaterThan(0);
    expect(handled).toBe(2);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
