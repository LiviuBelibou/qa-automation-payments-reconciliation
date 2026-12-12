import rateLimit from 'express-rate-limit';
import { requestLimits } from './rate-limit.js';
import express, { type RequestHandler } from 'express';
import { postgres, schema } from './store';
import { handle } from './service';
import { access, allow, roles } from './auth';

const auth = access(process.env);
const { pool, transaction } = postgres();
const app = express();
app.use(rateLimit(requestLimits));
app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});
app.post('/sessions', auth.login);
app.use(auth.authenticate);
app.delete('/sessions/current', auth.logout);

function run(action: string): RequestHandler {
  return async (req, res) => {
    const input = req.params.id === undefined ? req.body : req.params.id;
    const result = await handle(transaction, action, input);
    res.status(result.status).json(result.body);
  };
}

const json = express.json();
app.post('/parties', allow('sales'), json, run('/parties'));
app.post('/invoices', allow('sales'), json, run('/invoices'));
app.get('/invoices/:id', allow(...roles), run('/view'));
app.post('/invoices/:id/approve', allow('risk'), run('/approve'));
app.post('/quotes', allow(...roles), json, run('/quotes'));
app.post('/payments', allow('operations'), json, run('/payments'));
app.post(
  '/statements',
  allow('operations'),
  express.text({ type: 'application/xml' }),
  run('/statements'),
);

pool
  .query(schema)
  .then(() => app.listen(3198, '127.0.0.1'))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
    void pool.end();
  });
