import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
export const schema = readFileSync(join(__dirname, 'schema.sql'), 'utf8');
export type Query = (
  sql: string,
  ...args: (string | number | null)[]
) => Promise<Record<string, string | number | null>[]>;
export type Transaction = <T>(fn: (q: Query) => Promise<T>) => Promise<T>;
export function postgres() {
  const pool = new Pool({
    connectionString:
      process.env.PAYMENTS_LAB_DATABASE_URL ||
      'postgresql://lab:lab@127.0.0.1:5448/payments_lab',
    max: 8,
  });
  const transaction: Transaction = async (fn) => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const result = await fn(async (sql, ...args) => {
        let i = 0;
        return (
          await c.query(
            sql.replaceAll('?', () => '$' + ++i),
            args,
          )
        ).rows;
      });
      await c.query('COMMIT');
      return result;
    } catch (err) {
      await c.query('ROLLBACK');
      throw err;
    } finally {
      c.release();
    }
  };
  return { pool, transaction };
}
