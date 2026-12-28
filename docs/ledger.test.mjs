import test from 'node:test';
import assert from 'node:assert/strict';
import { cents, post, regress, totals } from './ledger.mjs';
test('integer cents support either decimal separator and reject ambiguous amounts', () => {
  assert.equal(cents('0.29'), 29);
  assert.equal(cents('12,3'), 1230);
  for (const invalid of ['0', '-1', '1.235', '123abc', '1e3', '10000000.01'])
    assert.throws(() => cents(invalid));
});
test('replays and conflicts do not change the stored invoice', () => {
  const invoice = { total: 1000, balance: 1000, rows: [] };
  post(invoice, 'a', 300);
  const before = structuredClone(invoice);
  post(invoice, 'a', 300);
  post(invoice, 'a', 400);
  assert.deepEqual(invoice, before);
});
test('cash conserved at both possible settlement orders', () => {
  for (const amounts of [
    [100, 300],
    [300, 100],
  ]) {
    const invoice = { total: 250, balance: 250, rows: [] };
    amounts.forEach((value, i) => post(invoice, i, value));
    assert.deepEqual(totals(invoice), {
      cash: 400,
      applied: 250,
      credit: 150,
      difference: 0,
    });
    assert.equal(invoice.balance, 0);
  }
});
test('report fault affects exactly the intended check and recovers', () => {
  assert.ok(regress(false).every((r) => r.pass));
  assert.deepEqual(
    regress(true)
      .filter((r) => !r.pass)
      .map((r) => r.actual),
    [-40000],
  );
  assert.ok(regress(false).every((r) => r.pass));
});
