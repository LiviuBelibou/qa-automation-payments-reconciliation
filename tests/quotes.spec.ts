import { test, expect } from './fixture';
// Independent golden values in cents, with rates in basis points.
for (const [principal, feeBps, annualBps, days, fee, interest] of [
  [1000000, 200, 800, 30, 20000, 6575],
  [10004, 1000, 0, 0, 1000, 0],
  [10005, 1000, 0, 0, 1001, 0],
  [10006, 1000, 0, 0, 1001, 0],
  [999995, 1000, 0, 0, 100000, 0],
  [1, 5000, 5000, 365, 1, 1],
  [1000000000, 10000, 10000, 365, 1000000000, 1000000000],
  [10000, 0, 365, 1, 0, 1],
  [10000, 0, 1000, 0, 0, 0],
]) {
  test(
    'quote ' + [principal, feeBps, annualBps, days].join('/'),
    async ({ lab: l }) => {
      expect(
        await l.post('/quotes', { principal, feeBps, annualBps, days }),
      ).toEqual({ fee, interest, cost: fee + interest });
    },
  );
}
for (const [key, value] of Object.entries({
  days: 366,
  principal: -1,
  feeBps: 10001,
  annualBps: 0.1,
})) {
  test('reject invalid ' + key, async ({ lab: l }) => {
    await l.post(
      '/quotes',
      { principal: 10000, feeBps: 0, annualBps: 0, days: 1, [key]: value },
      400,
    );
  });
}
