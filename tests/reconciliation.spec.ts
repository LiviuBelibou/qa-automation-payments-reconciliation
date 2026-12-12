import { test, expect } from './fixture';
function entry(
  l: { prefix: string; ref: string; iban: string },
  suffix: string,
  amount: number,
  reference = l.ref,
) {
  return (
    '<payment id="' +
    l.prefix +
    suffix +
    '" reference="' +
    reference +
    '" iban="' +
    l.iban +
    '" currency="EUR" amount="' +
    amount +
    '"/>'
  );
}
const statement = (...items: string[]) =>
  '<statement>' + items.join('\n') + '</statement>';
test('conflict in second entry rolls back first allocation', async ({
  lab: l,
}) => {
  await l.create();
  await l.pay(1000);
  const xml = statement(entry(l, 'a', 2000), entry(l, 'p', 999));
  expect(await l.post('/statements', xml, 409)).toEqual({
    error: 'id_conflict',
  });
  expect(await l.balance()).toBe(99000);
  expect(await l.sql('SELECT id FROM payments WHERE invoice=?', l.ref)).toEqual(
    [{ id: l.prefix + 'p' }],
  );
});
test('reimporting a statement does not book it twice', async ({ lab: l }) => {
  await l.create();
  const xml = statement(entry(l, 'a', 500), entry(l, 'b', 600));
  await l.post('/statements', xml);
  expect((await l.post('/statements', xml)).results).toEqual([
    expect.objectContaining({ replay: true }),
    expect.objectContaining({ replay: true }),
  ]);
  expect(await l.balance()).toBe(98900);
  expect(
    await l.sql('SELECT id FROM payments WHERE invoice=?', l.ref),
  ).toHaveLength(2);
});
test('unmatched payment held alongside successful settlement', async ({
  lab: l,
}) => {
  await l.create();
  const result = await l.post(
    '/statements',
    statement(entry(l, 'a', 500, l.ref + 'x'), entry(l, 'b', 100000)),
  );
  expect(result.results).toEqual([
    expect.objectContaining({ credit: 500, reason: 'unknown_invoice' }),
    expect.objectContaining({ allocated: 100000 }),
  ]);
  expect(await l.balance()).toBe(0);
});
for (const [name, xml] of Object.entries({
  empty: statement(),
  malformed: '<statement>',
  unsupported: statement('<transfer/>'),
  declaration: '<!DOCTYPE x>' + statement(),
  extra: statement('<payment/>junk'),
})) {
  test('reject ' + name + ' statement', async ({ lab: l }) => {
    expect(await l.post('/statements', xml, 400)).toEqual({
      error: 'invalid_statement',
    });
  });
}
test('reject zero value before importing any rows', async ({ lab: l }) => {
  await l.create();
  await l.post(
    '/statements',
    statement(entry(l, 'a', 300), entry(l, 'b', 0)),
    400,
  );
  expect(await l.balance()).toBe(100000);
});
