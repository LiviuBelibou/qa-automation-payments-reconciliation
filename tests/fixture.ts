import { asRole } from './session';
import { test as base, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../src/service';
import { postgres, schema, type Query, type Transaction } from '../src/store';
export const offline = process.env.OFFLINE === '1';
type Lab = {
  post: (
    path: string,
    data: unknown,
    status?: number,
  ) => Promise<Record<string, unknown>>;
  sql: Query;
  client: string;
  debtor: string;
  ref: string;
  iban: string;
  prefix: string;
  create: (
    total?: number,
    currency?: string,
    approve?: boolean,
  ) => Promise<void>;
  pay: (
    amount: number,
    id?: string,
    extra?: Record<string, unknown>,
    status?: number,
  ) => Promise<Record<string, unknown>>;
  balance: () => Promise<number>;
};
export const test = base.extend<{ lab: Lab }>({
  lab: async ({ request }, use) => {
    const prefix = randomUUID().replaceAll('-', '');
    const client = prefix + 'c',
      debtor = prefix + 'd',
      ref = prefix + 'i';
    const iban = 'NL01' + prefix.slice(0, 20).toUpperCase();
    const sqlite = offline ? new DatabaseSync(':memory:') : undefined;
    sqlite?.exec('PRAGMA foreign_keys=ON;' + schema);
    const pg = offline ? undefined : postgres();
    const sql: Query = async (s, ...args) => {
      if (sqlite)
        return sqlite
          .prepare(s.replace(' FOR UPDATE OF i', ''))
          .all(...args) as Record<string, string | number | null>[];
      let i = 0;
      return (
        await pg!.pool.query(
          s.replaceAll('?', () => '$' + ++i),
          args,
        )
      ).rows;
    };
    const tx: Transaction = async (fn) => {
      sqlite!.exec('BEGIN');
      try {
        const value = await fn(sql);
        sqlite!.exec('COMMIT');
        return value;
      } catch (e) {
        sqlite!.exec('ROLLBACK');
        throw e;
      }
    };
    const post: Lab['post'] = async (path, data, status = 200) => {
      if (offline) {
        const result = await handle(tx, path, data);
        expect(result.status).toBe(status);
        return result.body;
      }
      const role =
        path === '/approve'
          ? 'risk'
          : path === '/payments' || path === '/statements'
            ? 'operations'
            : 'sales';
      const url =
        path === '/approve' ? '/invoices/' + String(data) + '/approve' : path;
      const response = await request.post(url, {
        data: path === '/approve' ? undefined : (data as object),
        headers: {
          ...(await asRole(request, role)),
          ...(path === '/statements'
            ? { 'Content-Type': 'application/xml' }
            : {}),
        },
      });
      expect(response.status(), await response.text()).toBe(status);
      return response.json();
    };
    const create: Lab['create'] = async (
      total = 100000,
      currency = 'EUR',
      approve = true,
    ) => {
      await post('/parties', {
        id: client,
        role: 'client',
        iban: iban.replace('NL', 'PL'),
      });
      await post('/parties', { id: debtor, role: 'debtor', iban });
      await post('/invoices', { id: ref, client, debtor, total, currency });
      if (approve) await post('/approve', ref);
    };
    const pay: Lab['pay'] = (
      amount,
      id = prefix + 'p',
      extra = {},
      status = 200,
    ) =>
      post(
        '/payments',
        { id, reference: ref, iban, currency: 'EUR', amount, ...extra },
        status,
      );
    const balance = async () =>
      Number(
        (await sql('SELECT balance FROM invoices WHERE id=?', ref))[0].balance,
      );
    try {
      await use({
        sql,
        post,
        create,
        pay,
        balance,
        client,
        debtor,
        ref,
        iban,
        prefix,
      });
    } finally {
      sqlite?.close();
      if (pg) {
        try {
          await pg.transaction(async (q) => {
            await q('DELETE FROM payments WHERE id LIKE ?', prefix + '%');
            await q('DELETE FROM invoices WHERE id=?', ref);
            await q('DELETE FROM parties WHERE id IN (?,?)', client, debtor);
          });
        } finally {
          await pg.pool.end();
        }
      }
    }
  },
});
export { expect };
