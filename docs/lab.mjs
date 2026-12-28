/* global document, indexedDB */
import { cents, post, regress, totals } from './ledger.mjs';
const $ = (id) => document.getElementById(id);
const eur = (n) =>
  new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(
    n / 100,
  );
const fresh = (total) => ({ id: 'INV-001', total, balance: total, rows: [] });
let memory = fresh(100000),
  db,
  defect = false;
function element(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}
function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('liviu-payments-qa', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('invoices');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// Each submission reads and writes in a single transaction on the same store.
// Concurrent submissions are serialized by IndexedDB.
function mutate(fn) {
  if (!db) return Promise.resolve(fn(memory));
  return new Promise((resolve, reject) => {
    const tx = db.transaction('invoices', 'readwrite');
    const store = tx.objectStore('invoices');
    const req = store.get('INV-001');
    let result;
    req.onsuccess = () => {
      const record = req.result || fresh(100000);
      result = fn(record);
      store.put(record, record.id);
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}
const read = () => mutate((record) => record);
const reset = (total) =>
  mutate((record) => Object.assign(record, fresh(total)));
const send = (n, retry = false) =>
  mutate((record) => {
    const id =
      'TX-' + String(record.rows.length + (retry ? 0 : 1)).padStart(3, '0');
    return id + ' · ' + post(record, id, n);
  });
function results() {
  const checks = regress(defect);
  $('verdict').textContent =
    checks.filter((c) => c.pass).length +
    ' / ' +
    checks.length +
    ' checks passed · fixed test invoice';
  $('results').replaceChildren(
    ...checks
      .sort((a, b) => a.pass - b.pass)
      .map((check) => {
        const row = element('div', '');
        row.className = check.pass ? 'pass' : 'fail';
        row.append(
          element('b', check.pass ? 'PASS' : 'FAIL'),
          element('span', check.name),
          element(
            'span',
            'Expected ' + check.expected + ' · Actual ' + check.actual,
          ),
        );
        return row;
      }),
  );
}
async function render(message) {
  const inv = await read();
  const { cash, applied, credit, difference } = totals(inv, defect);
  $('amount').value = (inv.total / 100).toFixed(2);
  $('metrics').replaceChildren(
    ...[
      ['Invoice', inv.total],
      ['Received', cash],
      ['Outstanding', inv.balance],
      ['Credit', credit],
    ].map(([label, n]) => {
      const box = element('div', label);
      box.append(element('strong', eur(n)));
      return box;
    }),
  );
  $('state').textContent =
    inv.balance === 0
      ? 'Paid'
      : inv.balance === inv.total
        ? 'Open'
        : 'Partially paid';
  $('fill').style.width = 100 * (1 - inv.balance / inv.total) + '%';
  $('source').textContent = db
    ? 'IndexedDB · local'
    : 'Memory only · storage unavailable';
  $('feedback').textContent = message;
  $('retry').disabled = !inv.rows.length;
  $('rows').replaceChildren(
    ...inv.rows.map((r) => {
      const tr = element('tr', '');
      tr.append(
        element('td', r.id),
        ...[r.amount, r.applied, r.credit, r.balance].map((n) =>
          element('td', eur(n)),
        ),
      );
      return tr;
    }),
  );
  if (!inv.rows.length) {
    const tr = $('rows').insertRow();
    const td = tr.insertCell();
    td.colSpan = 5;
    td.textContent = 'Post a payment or run the guided example to see records.';
  }
  $('raw').textContent = JSON.stringify(inv, null, 2);
  $('equation').textContent =
    eur(cash) +
    ' received − ' +
    eur(applied) +
    ' applied − ' +
    eur(credit) +
    ' credit = ' +
    eur(difference);
  $('equation').className = difference ? 'bad' : 'good';
  $('bug').textContent = defect ? 'Restore & rerun' : 'Simulate defect';
  $('explanation').textContent = defect
    ? 'The faulty report counts credit as both applied and unallocated. Stored rows stay intact. The test invoice always includes a €400 overpayment.'
    : 'Applied cash plus unallocated credit should equal receipts. The test suite uses its own invoice.';
}
function action(id, fn, event = 'click') {
  $(id).addEventListener(event, async (e) => {
    e.preventDefault();
    const buttons = document.querySelectorAll('button');
    for (const b of buttons) b.disabled = true;
    try {
      const message = await fn();
      for (const b of buttons) b.disabled = false;
      await render(message);
    } catch (err) {
      for (const b of buttons) b.disabled = false;
      await render(err.message);
    }
  });
}
async function parallel() {
  return Promise.all([send(50000), send(50000)]);
}
async function init() {
  try {
    db = await open();
  } catch {
    db = null;
  }
  await render(
    'Use the sample invoice or enter your own amount. All data stays in this browser.',
  );
  action(
    'issue',
    async () => {
      await reset(cents($('amount').value));
      defect = false;
      $('results').replaceChildren();
      $('verdict').textContent = 'Ready to test';
      return 'New approved invoice created.';
    },
    'submit',
  );
  action('pay', () => send(cents($('value').value)), 'submit');
  action('retry', () => send(cents($('value').value), true));
  action('parallel', async () => {
    const ids = await parallel();
    $('value').value = '500.00';
    return ids.join(' · ');
  });
  action('example', async () => {
    defect = false;
    await reset(100000);
    await send(40000);
    const retry = await send(40000, true);
    await parallel();
    $('value').value = '500.00';
    results();
    return (
      '€400 posted. ' +
      retry +
      '. Two €500 payments settled the remaining €600 and left €400 credit.'
    );
  });
  action('bug', () => {
    defect = !defect;
    results();
    return defect
      ? 'Reporting defect enabled. See the failed check below.'
      : 'Reporting rule restored. Checks rerun.';
  });
  action('tests', () => {
    results();
    return 'Regression run complete.';
  });
  $('verdict').textContent = 'Ready to test';
}
init().catch(() => {
  $('feedback').textContent =
    'Could not open this ledger. Reload to try again.';
});
