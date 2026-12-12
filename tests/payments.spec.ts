import { test, expect, offline } from './fixture';
test('invoice links the two parties and starts fully outstanding', async ({
  lab: l,
}) => {
  await l.create();
  expect(await l.sql('SELECT * FROM invoices WHERE id=?', l.ref)).toEqual([
    {
      id: l.ref,
      client: l.client,
      debtor: l.debtor,
      total: 100000,
      balance: 100000,
      currency: 'EUR',
    },
  ]);
});
for (const [name, patch] of Object.entries({
  zero: { total: 0 },
  negative: { total: -1 },
  fraction: { total: 4.2 },
  unsupported: { currency: 'USD' },
  excess: { total: 1000000001 },
  extra: { balance: 0 },
})) {
  test('reject invoice ' + name, async ({ lab: l }) => {
    await l.post(
      '/invoices',
      {
        id: l.ref,
        client: l.client,
        debtor: l.debtor,
        total: 300,
        currency: 'EUR',
        ...patch,
      },
      400,
    );
    expect(await l.sql('SELECT id FROM invoices WHERE id=?', l.ref)).toEqual(
      [],
    );
  });
}
test('reject reversed party roles', async ({ lab: l }) => {
  await l.create();
  await l.post(
    '/invoices',
    {
      id: l.ref + 'x',
      client: l.debtor,
      debtor: l.client,
      total: 30,
      currency: 'EUR',
    },
    409,
  );
});
test('reject duplicate IBAN', async ({ lab: l }) => {
  await l.create();
  await l.post(
    '/parties',
    { id: l.prefix + 'x', role: 'client', iban: l.iban },
    409,
  );
});
test('duplicate invoice cannot overwrite a partial balance', async ({
  lab: l,
}) => {
  await l.create();
  await l.pay(300);
  await l.post(
    '/invoices',
    {
      id: l.ref,
      client: l.client,
      debtor: l.debtor,
      total: 1,
      currency: 'EUR',
    },
    409,
  );
  expect(await l.balance()).toBe(99700);
});
for (const amount of [1, 30000, 99999, 100000, 100001, 150000]) {
  test('allocate ' + amount + ' minor units', async ({ lab: l }) => {
    await l.create();
    const result = await l.pay(amount);
    const allocated = Math.min(100000, amount);
    expect(result).toMatchObject({
      allocated,
      credit: amount - allocated,
      replay: false,
      reason: 'matched',
    });
    expect(await l.balance()).toBe(100000 - allocated);
    expect(
      await l.sql(
        'SELECT amount,allocated,invoice FROM payments WHERE id=?',
        l.prefix + 'p',
      ),
    ).toEqual([{ amount, allocated, invoice: l.ref }]);
  });
}
test('three instalments then an extra payment', async ({ lab: l }) => {
  await l.create(1000000);
  for (const [amount, balance] of [
    [300000, 700000],
    [500000, 200000],
    [200000, 0],
    [50000, 0],
  ]) {
    const row = await l.pay(amount, l.prefix + amount);
    expect(await l.balance()).toBe(balance);
    expect(row.credit).toBe(amount === 50000 ? 50000 : 0);
  }
});
test('retry after settlement preserves original allocation', async ({
  lab: l,
}) => {
  await l.create();
  await l.pay(70000);
  await l.pay(30000, l.prefix + 'b');
  expect(await l.pay(70000)).toMatchObject({
    replay: true,
    allocated: 70000,
    credit: 0,
  });
  expect(
    await l.sql('SELECT id FROM payments WHERE invoice=?', l.ref),
  ).toHaveLength(2);
  expect(await l.balance()).toBe(0);
});
test('conflicting retry preserves original row', async ({ lab: l }) => {
  await l.create();
  await l.pay(100);
  await l.pay(200, undefined, {}, 409);
  expect(await l.balance()).toBe(99900);
  expect(
    await l.sql('SELECT amount FROM payments WHERE invoice=?', l.ref),
  ).toEqual([{ amount: 100 }]);
});
for (const [reason, patch] of Object.entries({
  unknown_invoice: { reference: 'missing' },
  wrong_iban: { iban: 'NL00XXXXXXXXXXXX' },
  wrong_currency: { currency: 'PLN' },
})) {
  test('hold for review ' + reason, async ({ lab: l }) => {
    await l.create();
    expect(await l.pay(600, undefined, patch)).toMatchObject({
      reason,
      credit: 600,
      allocated: 0,
      invoice: null,
    });
    expect(await l.balance()).toBe(100000);
    expect(
      await l.sql('SELECT reason FROM payments WHERE id=?', l.prefix + 'p'),
    ).toEqual([{ reason }]);
  });
}
test('PLN settlement', async ({ lab: l }) => {
  await l.create(501, 'PLN');
  await l.pay(501, undefined, { currency: 'PLN' });
  expect(await l.balance()).toBe(0);
});
for (const [key, value] of Object.entries({
  amount: 0,
  iban: 'bad',
  currency: 'BTC',
  reference: '',
  allocated: 60,
  id: ' ',
})) {
  test('reject payment field ' + key, async ({ lab: l }) => {
    await l.create();
    await l.pay(600, undefined, { [key]: value }, 400);
    expect(await l.balance()).toBe(100000);
    expect(
      await l.sql('SELECT * FROM payments WHERE invoice=?', l.ref),
    ).toEqual([]);
  });
}
test.describe('PostgreSQL locking', () => {
  test.skip(
    offline,
    'Requires independent HTTP requests and PostgreSQL row locks',
  );
  for (const same of [true, false]) {
    test(
      same ? 'simultaneous retry' : 'simultaneous overpayment',
      async ({ lab: l }) => {
        await l.create();
        const id = l.prefix + 'a';
        const rows = await Promise.all([
          l.pay(70000, id),
          l.pay(70000, same ? id : l.prefix + 'b'),
        ]);
        expect(rows.filter((r) => r.replay)).toHaveLength(same ? 1 : 0);
        const saved = await l.sql(
          'SELECT amount,allocated FROM payments WHERE invoice=?',
          l.ref,
        );
        expect(saved).toHaveLength(same ? 1 : 2);
        expect(saved.reduce((n, r) => n + Number(r.allocated), 0)).toBe(
          same ? 70000 : 100000,
        );
        expect(await l.balance()).toBe(same ? 30000 : 0);
      },
    );
  }
});
