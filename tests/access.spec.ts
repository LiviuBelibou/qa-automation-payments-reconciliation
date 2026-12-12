import { test, expect, offline } from './fixture';
import { asRole, bearer, login } from './session';
import { roles, randomKey, keyName, sessions } from '../src/auth';

function testKeys() {
  return Object.fromEntries(roles.map((role) => [keyName(role), randomKey()]));
}

test('session expires exactly at the 15 minute boundary', () => {
  let time = 0;
  const env = testKeys();
  const auth = sessions(env, () => time);
  const session = auth.issue(env[keyName('sales')])!;
  expect(auth.lookup(session.token)).toBe('sales');
  time = 899999;
  expect(auth.lookup(session.token)).toBe('sales');
  time = 900000;
  expect(auth.lookup(session.token)).toBeUndefined();
});

test('missing, malformed or shared role credentials prevent startup', () => {
  const env = testKeys();
  expect(() => sessions({})).toThrow('Missing or invalid');
  expect(() => sessions({ ...env, PAYMENTS_RISK_KEY: 'short' })).toThrow(
    'Missing or invalid',
  );
  expect(() =>
    sessions({ ...env, PAYMENTS_RISK_KEY: env.PAYMENTS_SALES_KEY }),
  ).toThrow('distinct');
});

test('a pending invoice cannot receive money until Risk approves it', async ({
  lab: l,
}) => {
  await l.create(10000, 'EUR', false);
  expect(await l.pay(1000, undefined, {}, 409)).toEqual({
    error: 'approval_required',
  });
  expect(await l.balance()).toBe(10000);
  expect(
    await l.sql('SELECT id FROM payments WHERE id=?', l.prefix + 'p'),
  ).toHaveLength(0);
  await l.post('/approve', l.ref);
  await l.post('/approve', l.ref);
  expect(
    await l.sql('SELECT invoice FROM invoice_approvals WHERE invoice=?', l.ref),
  ).toHaveLength(1);
  await l.pay(1000);
  expect(await l.balance()).toBe(9000);
});

test('pending invoice rolls back earlier rows in the same statement', async ({
  lab: l,
}) => {
  await l.create(500, 'EUR', false);
  const entry = (id: string, ref: string) =>
    '<payment id="' +
    l.prefix +
    id +
    '" reference="' +
    ref +
    '" iban="' +
    l.iban +
    '" currency="EUR" amount="100"/>';
  const xml =
    '<statement>' +
    entry('first', l.ref + 'x') +
    entry('last', l.ref) +
    '</statement>';
  expect(await l.post('/statements', xml, 409)).toEqual({
    error: 'approval_required',
  });
  expect(
    await l.sql('SELECT id FROM payments WHERE id LIKE ?', l.prefix + '%'),
  ).toHaveLength(0);
  expect(await l.balance()).toBe(500);
});

test('an unmatched transfer remains idempotent when its invoice is later created', async ({
  lab: l,
}) => {
  await l.pay(100);
  await l.create(500, 'EUR', false);
  expect(await l.pay(100)).toMatchObject({
    reason: 'unknown_invoice',
    replay: true,
    allocated: 0,
  });
  expect(await l.balance()).toBe(500);
});

test('Risk cannot approve an unknown invoice', async ({ lab: l }) => {
  expect(await l.post('/approve', l.ref, 404)).toEqual({
    error: 'invoice_not_found',
  });
});

test.describe('HTTP access controls', () => {
  test.skip(offline, 'Requires the HTTP authentication middleware');
  test('login rejects an invalid key and an asserted role', async ({
    request,
  }) => {
    const response = await request.post('/sessions', {
      headers: bearer(randomKey()),
      data: { role: 'risk' },
    });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  });
  test('an API key cannot substitute for a session', async ({ request }) => {
    const response = await request.get('/invoices/sample', {
      headers: bearer(process.env.PAYMENTS_SALES_KEY!),
    });
    expect(response.status()).toBe(401);
  });
  test('logout revokes only the current session', async ({ request }) => {
    const headers = bearer(await login(request, 'sales'));
    const second = bearer(await login(request, 'sales'));
    expect(
      (await request.delete('/sessions/current', { headers })).status(),
    ).toBe(204);
    expect((await request.get('/invoices/missing', { headers })).status()).toBe(
      401,
    );
    expect(
      (await request.get('/invoices/missing', { headers: second })).status(),
    ).toBe(404);
  });
  for (const path of [
    '/parties',
    '/invoices',
    '/invoices/example/approve',
    '/payments',
    '/statements',
    '/quotes',
  ]) {
    test('anonymous POST denied on ' + path, async ({ request }) => {
      const response = await request.post(path);
      expect(response.status()).toBe(401);
      expect(response.headers()['www-authenticate']).toBe('Bearer');
    });
  }
  test('anonymous invoice reads denied', async ({ request }) => {
    expect((await request.get('/invoices/example')).status()).toBe(401);
  });
  for (const role of roles) {
    test(
      role + ' can view invoice approval state and request quotes',
      async ({ request, lab: l }) => {
        await l.create(1000, 'EUR', false);
        const headers = await asRole(request, role);
        const get = async () => {
          const r = await request.get('/invoices/' + l.ref, { headers });
          expect(r.status()).toBe(200);
          return r.json();
        };
        expect(await get()).toMatchObject({
          id: l.ref,
          approved: false,
          balance: 1000,
        });
        await l.post('/approve', l.ref);
        expect(await get()).toMatchObject({ approved: true });
        const r = await request.post('/quotes', {
          headers,
          data: { principal: 1000, feeBps: 100, annualBps: 0, days: 1 },
        });
        expect(r.status()).toBe(200);
        expect(await r.json()).toEqual({ fee: 10, interest: 0, cost: 10 });
      },
    );
    test(
      role + ' cannot perform another team’s writes',
      async ({ request, lab: l }) => {
        await l.create(1000, 'EUR', false);
        const headers = { ...(await asRole(request, role)), 'X-Role': 'risk' };
        const denied = async (path: string, data: object | string) => {
          const response = await request.post(path, {
            headers: {
              ...headers,
              ...(typeof data === 'string'
                ? { 'Content-Type': 'application/xml' }
                : {}),
            },
            data,
          });
          expect(response.status(), path).toBe(403);
          expect(await response.json()).toEqual({ error: 'forbidden' });
        };
        if (role !== 'sales') {
          await denied('/parties', {
            id: l.prefix + 'x',
            iban: l.iban.replace('NL', 'FR'),
            role: 'client',
          });
          await denied('/invoices', {
            id: l.ref + 'x',
            client: l.client,
            debtor: l.debtor,
            total: 50,
            currency: 'EUR',
          });
          expect(
            await l.sql('SELECT id FROM parties WHERE id=?', l.prefix + 'x'),
          ).toHaveLength(0);
          expect(
            await l.sql('SELECT id FROM invoices WHERE id=?', l.ref + 'x'),
          ).toHaveLength(0);
        }
        if (role !== 'risk') {
          await denied('/invoices/' + l.ref + '/approve', {});
          expect(
            await l.sql(
              'SELECT invoice FROM invoice_approvals WHERE invoice=?',
              l.ref,
            ),
          ).toHaveLength(0);
        }
        if (role !== 'operations') {
          await l.post('/approve', l.ref);
          await denied('/payments', {
            id: l.prefix + 'p',
            reference: l.ref,
            iban: l.iban,
            amount: 500,
            currency: 'EUR',
          });
          await denied(
            '/statements',
            '<statement><payment id="' +
              l.prefix +
              'q" reference="' +
              l.ref +
              '" iban="' +
              l.iban +
              '" currency="EUR" amount="500"/></statement>',
          );
          expect(
            await l.sql('SELECT id FROM payments WHERE invoice=?', l.ref),
          ).toHaveLength(0);
          expect(await l.balance()).toBe(1000);
        }
      },
    );
  }
});
