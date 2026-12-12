import { z } from 'zod';
import type { Transaction, Query } from './store';
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const iban = z.string().regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/);
const currency = z.enum(['EUR', 'PLN']);
const amount = z.number().int().min(1).max(1_000_000_000);
const party = z.strictObject({ id, role: z.enum(['client', 'debtor']), iban });
const invoice = z.strictObject({
  id,
  client: id,
  debtor: id,
  currency,
  total: amount,
});
const payment = z.strictObject({ id, reference: id, iban, currency, amount });
const rate = z.number().int().min(0).max(10000);
const quote = z.strictObject({
  principal: amount,
  feeBps: rate,
  annualBps: rate,
  days: z.number().int().min(0).max(365),
});
class Conflict extends Error {}
class MissingInvoice extends Error {}
function halfUp(n: bigint, d: bigint) {
  return Number((n + d / 2n) / d);
}
function calculate(input: unknown) {
  const { principal, feeBps, annualBps, days } = quote.parse(input);
  const fee = halfUp(BigInt(principal) * BigInt(feeBps), 10000n);
  const interest = halfUp(
    BigInt(principal) * BigInt(annualBps) * BigInt(days),
    3650000n,
  );
  return { fee, interest, cost: fee + interest };
}
// A deliberately narrow synthetic XML dialect. Only empty elements with ordered attributes are accepted.
function entries(input: unknown) {
  const xml = z.string().max(32000).parse(input).trim();
  if (!xml.startsWith('<statement>') || !xml.endsWith('</statement>'))
    throw new Conflict('invalid_statement');
  let rest = xml.slice(11, -12).trim();
  const rows = [];
  while (rest) {
    const match =
      /^<payment id="([\w-]+)" reference="([\w-]+)" iban="([A-Z0-9]+)" currency="([A-Z]+)" amount="([1-9]\d*)"\s*\/>/.exec(
        rest,
      );
    if (!match || rows.length >= 100) throw new Conflict('invalid_statement');
    const [, id, reference, iban, currency, value] = match;
    rows.push(
      payment.parse({ id, reference, iban, currency, amount: Number(value) }),
    );
    rest = rest.slice(match[0].length).trim();
  }
  if (!rows.length) throw new Conflict('invalid_statement');
  return rows;
}
function replay(
  old: Record<string, string | number | null>,
  p: z.infer<typeof payment>,
) {
  if (Object.entries(p).some(([key, val]) => old[key] !== val))
    throw new Conflict('id_conflict');
  return { ...old, credit: p.amount - Number(old.allocated), replay: true };
}

async function allocate(q: Query, p: z.infer<typeof payment>) {
  const [inv] = await q(
    'SELECT i.balance,i.currency,d.iban, EXISTS (SELECT 1 FROM invoice_approvals a WHERE a.invoice=i.id) AS approved FROM invoices i JOIN parties d ON i.debtor=d.id WHERE i.id=? FOR UPDATE OF i',
    p.reference,
  );
  const reason = !inv
    ? 'unknown_invoice'
    : inv.currency !== p.currency
      ? 'wrong_currency'
      : inv.iban !== p.iban
        ? 'wrong_iban'
        : 'matched';
  const matched = reason === 'matched';
  if (matched && !inv.approved) {
    // A transfer can predate the invoice and have an existing unmatched record.
    const [existing] = await q('SELECT * FROM payments WHERE id=?', p.id);
    if (existing) return replay(existing, p);
    throw new Conflict('approval_required');
  }
  const allocated = matched ? Math.min(p.amount, Number(inv.balance)) : 0;
  const [row] = await q(
    'INSERT INTO payments (id,reference,iban,currency,amount,invoice,allocated,reason) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING *',
    p.id,
    p.reference,
    p.iban,
    p.currency,
    p.amount,
    matched ? p.reference : null,
    allocated,
    reason,
  );
  if (!row) {
    const [old] = await q('SELECT * FROM payments WHERE id=?', p.id);
    return replay(old, p);
  }
  if (allocated)
    await q(
      'UPDATE invoices SET balance=balance-? WHERE id=?',
      allocated,
      p.reference,
    );
  return { ...row, credit: p.amount - allocated, replay: false };
}
export async function handle(tx: Transaction, path: string, input: unknown) {
  try {
    const body = await tx(async (q) => {
      switch (path) {
        case '/view': {
          const [row] = await q(
            'SELECT i.*, EXISTS (SELECT 1 FROM invoice_approvals a WHERE a.invoice=i.id) AS approved FROM invoices i WHERE i.id=?',
            id.parse(input),
          );
          if (!row) throw new MissingInvoice();
          return { ...row, approved: Boolean(row.approved) };
        }
        case '/approve': {
          const reference = id.parse(input);
          const [row] = await q(
            'INSERT INTO invoice_approvals (invoice) SELECT id FROM invoices WHERE id=? ON CONFLICT(invoice) DO NOTHING RETURNING invoice',
            reference,
          );
          if (!row) {
            const [existing] = await q(
              'SELECT invoice FROM invoice_approvals WHERE invoice=?',
              reference,
            );
            if (!existing) throw new MissingInvoice();
          }
          return { id: reference, approved: true };
        }
        case '/quotes':
          return calculate(input);
        case '/parties': {
          const p = party.parse(input);
          const [row] = await q(
            'INSERT INTO parties (id,role,iban) VALUES (?,?,?) ON CONFLICT DO NOTHING RETURNING *',
            p.id,
            p.role,
            p.iban,
          );
          if (!row) throw new Conflict('duplicate_party');
          return row;
        }
        case '/invoices': {
          const v = invoice.parse(input);
          const [row] = await q(
            "INSERT INTO invoices (id,client,debtor,currency,total,balance) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM parties WHERE id=? AND role='client') AND EXISTS (SELECT 1 FROM parties WHERE id=? AND role='debtor') ON CONFLICT DO NOTHING RETURNING *",
            v.id,
            v.client,
            v.debtor,
            v.currency,
            v.total,
            v.total,
            v.client,
            v.debtor,
          );
          if (!row) throw new Conflict('invoice_conflict');
          return row;
        }
        case '/payments':
          return allocate(q, payment.parse(input));
        case '/statements': {
          const results = [];
          for (const p of entries(input)) results.push(await allocate(q, p));
          return { results };
        }
        default:
          throw new Conflict('unknown_path');
      }
    });
    return { status: 200, body };
  } catch (e) {
    if (e instanceof MissingInvoice)
      return { status: 404, body: { error: 'invoice_not_found' } };
    if (e instanceof z.ZodError)
      return { status: 400, body: { error: 'invalid_input' } };
    if (e instanceof Conflict)
      return {
        status: e.message === 'invalid_statement' ? 400 : 409,
        body: { error: e.message },
      };
    throw e;
  }
}
