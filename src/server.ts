import rateLimit from 'express-rate-limit';
import { requestLimits } from './rate-limit.js';
import express from 'express';
import { postgres, schema } from './store';
import { handle } from './service';
const { pool, transaction } = postgres();
const app = express();
app.use(rateLimit(requestLimits));
app.use(express.json(), express.text({ type: 'application/xml' }));
app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});
app.post(
  ['/parties', '/invoices', '/payments', '/quotes', '/statements'],
  async (req, res) => {
    const result = await handle(transaction, req.path, req.body);
    res.status(result.status).json(result.body);
  },
);
pool
  .query(schema)
  .then(() => app.listen(3198, '127.0.0.1'))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
    void pool.end();
  });
