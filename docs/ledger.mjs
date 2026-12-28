export function cents(raw) {
  const match = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(String(raw).trim());
  if (!match)
    throw new Error('Use a positive EUR amount with at most two decimals.');
  const amount =
    Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  if (amount < 1 || amount > 1_000_000_000)
    throw new Error('Enter €0.01 to €10,000,000.');
  return amount;
}
export function allocate(balance, incoming) {
  const applied = Math.min(balance, incoming);
  return { applied, credit: incoming - applied, balance: balance - applied };
}
export function post(invoice, id, amount) {
  const previous = invoice.rows.find((r) => r.id === id);
  if (previous)
    return previous.amount === amount ? 'Replay ignored' : 'Conflict rejected';
  const allocation = allocate(invoice.balance, amount);
  invoice.rows.push({ id, amount, ...allocation });
  invoice.balance = allocation.balance;
  return 'Booked';
}
export function totals(invoice, defect = false) {
  const sum = (key) => invoice.rows.reduce((total, row) => total + row[key], 0);
  const cash = sum('amount'),
    credit = sum('credit');
  const applied = sum('applied') + (defect ? credit : 0);
  return { cash, applied, credit, difference: cash - applied - credit };
}
export function regress(defect = false) {
  const invoice = { total: 100000, balance: 100000, rows: [] };
  const results = [];
  function check(name, expected, actual) {
    results.push({ name, expected, actual, pass: actual === expected });
  }
  post(invoice, 'P1', 40000);
  check('Partial payment · remaining cents', 60000, invoice.balance);
  check('Same ID and amount', 'Replay ignored', post(invoice, 'P1', 40000));
  check('Changed amount', 'Conflict rejected', post(invoice, 'P1', 40001));
  check('Unique payments', 1, invoice.rows.length);
  post(invoice, 'P2', 50000);
  post(invoice, 'P3', 50000);
  check('Balance floor · cents', 0, invoice.balance);
  check('Unallocated credit · cents', 40000, invoice.rows[2].credit);
  check(
    'Cash minus allocations and credit · cents',
    0,
    totals(invoice, defect).difference,
  );
  check('Decimal input · cents', 29, cents('0.29'));
  return results;
}
