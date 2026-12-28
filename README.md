# Payments and reconciliation

What happens if a bank sends the same payment twice, or two payments arrive together? This Playwright project checks the API response and queries PostgreSQL independently to see what the application actually booked.

The lab uses a small Express service and synthetic data. It has no connection to a bank. Use only a disposable test database.

[![Payments checks](https://github.com/LiviuBelibou/qa-automation-payments-reconciliation/actions/workflows/tests.yml/badge.svg)](https://github.com/LiviuBelibou/qa-automation-payments-reconciliation/actions/workflows/tests.yml)

[**Open Payments QA Lab**](https://liviubelibou.github.io/qa-automation-payments-reconciliation/) · [Test strategy and release criteria](docs/test-strategy.md) · [Payment tests](tests/payments.spec.ts)

## Reproduce a reconciliation failure

1. Select **Run guided example** to reset the sample ledger. Post €400 against a €1,000 invoice, replay the same ID and send two €500 payments together.
2. Inspect the three saved records. Receipts of €1,400 must equal €1,000 applied plus €400 in credit. The invoice balance should be zero.
3. Select **Simulate defect**. The report counts credit twice, producing a −€400 discrepancy. The underlying rows stay intact. Select **Restore & rerun** to see all eight checks pass again.

The static demo uses integer cents and local IndexedDB transactions with an in-memory fallback. It starts with an approved invoice. Its browser checks use a separate fixed example. Run `node --test docs/ledger.test.mjs` to check the model independently.

## What the integration suite proves

```mermaid
flowchart LR
  A[Playwright] -->|HTTP requests| B[Express API]
  B --> C[Approval and allocation rules]
  C -->|Transaction and row lock| D[(PostgreSQL)]
  D -->|Independent SQL checks| A
```

The [concurrency cases](tests/payments.spec.ts) send simultaneous requests to the API. Only the PostgreSQL suite exercises server-side row locks. The browser demonstration and the offline suite exercise different storage implementations.

## Run locally

Use Node.js 24 and Docker Compose. From a fresh checkout, run the following in the project directory.

```sh
npm ci
npm run db:up
npm run check
npm run report -- playwright-report/api
```

Playwright starts the API on 127.0.0.1 port 3198 and shuts it down after the suite. No browser binaries or environment file are required. The database uses port 5448 and a named volume. Stop the container with `npm run db:down`. For an interactive API session, follow the role setup below. Stop that session before running the suite.

| Command                | What it checks                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run quality`      | TypeScript, ESLint and Prettier                                                                   |
| `npm run test:offline` | Calls the service directly against in-memory SQLite. Omits HTTP and PostgreSQL locking.           |
| `npm run test:api`     | Sends HTTP requests, queries PostgreSQL and includes concurrent submissions.                      |
| `npm run check`        | Runs quality checks followed by both suites. The two suites share tests, so their counts overlap. |

The default connection is local. For an isolated replacement database, set `PAYMENTS_LAB_DATABASE_URL` for both server and tests. The service creates tables on startup. The test fixture deletes records belonging to its random test prefix. Never point it at a shared business database.

## Roles and sessions

Sales creates the invoice, Risk approves it and Operations applies the payment. Each team has one role key. The server determines the role from that key. Clients cannot select roles through request fields or extra headers.

| Action                                   | Sales | Risk | Operations |
| ---------------------------------------- | ----- | ---- | ---------- |
| Create a client, debtor or invoice       | Yes   | No   | No         |
| Read an invoice or calculate a quote     | Yes   | Yes  | Yes        |
| Approve an invoice                       | No    | Yes  | No         |
| Register a payment or import a statement | No    | No   | Yes        |

Playwright generates fresh keys automatically. No GitHub secrets or local credentials are needed for tests. For manual use, start the database, then run these commands in a dedicated shell.

```sh
export PAYMENTS_SALES_KEY="$(openssl rand -hex 32)"
export PAYMENTS_RISK_KEY="$(openssl rand -hex 32)"
export PAYMENTS_OPERATIONS_KEY="$(openssl rand -hex 32)"
npm start &
```

Once the service is listening, run this example in the same shell to request a quote and sign out. It keeps credentials out of the command output.

```sh
node --input-type=module <<'JS'
const base = 'http://127.0.0.1:3198';
const headers = token => ({Authorization: 'Bearer ' + token});
const login = await fetch(base + '/sessions', {
  method: 'POST', headers: headers(process.env.PAYMENTS_SALES_KEY)
});
if (!login.ok) throw new Error('Login failed ' + login.status);
const {token} = await login.json();
try {
  const quote = await fetch(base + '/quotes', {
    method: 'POST',
    headers: {...headers(token), 'Content-Type': 'application/json'},
    body: JSON.stringify({principal:1000000,feeBps:200,annualBps:800,days:30})
  });
  console.log(quote.status, await quote.json());
} finally {
  await fetch(base + '/sessions/current', {method:'DELETE', headers:headers(token)});
}
JS
```

Use `fg` and Ctrl+C to stop the manual server before running Playwright. Close the shell to discard the exported keys.

## Follow one invoice

An approved EUR 1,000 invoice starts with a balance of 100,000 cents. Two separate transfers of 70,000 cents arrive together. One transaction locks the invoice and allocates 70,000. The next sees 30,000 left and records 40,000 as unallocated credit. Which transfer arrives first is irrelevant. If both requests carry the same ID and identical data, the second is a replay and the invoice still has 30,000 outstanding.

Read the [concurrent payment tests](tests/payments.spec.ts), [allocation logic](src/service.ts) and [database constraints](src/schema.sql) together.

## API contract

Only `GET /health` is public. Send `Authorization: Bearer <role-key>` to `POST /sessions` to receive HTTP 201 and a token valid for 900 seconds. Use `Authorization: Bearer <token>` for all business requests. `DELETE /sessions/current` revokes the current token and returns 204. Invalid or expired credentials return 401. A valid session without permission returns 403.

Invoices start pending approval, including invoices created before the approval table existed. Repeated approval is safe. A matching payment before approval returns 409 with `approval_required` and rolls back the entire statement if imported. Unmatched funds still go to review. Reading or approving an unknown invoice returns 404.

Send JSON unless the table specifies XML. Successful submissions return HTTP 200. Validation failures return 400 and conflicting IDs or invalid party relationships return 409.

| Method and path             | Example payload                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| GET /health                 | No body. Checks database connectivity.                                                      |
| POST /parties               | `{"id":"c1","role":"client","iban":"NL01CLIENT000001"}`                                     |
| POST /parties               | `{"id":"d1","role":"debtor","iban":"NL02DEBTOR000001"}`                                     |
| POST /invoices              | `{"id":"inv1","client":"c1","debtor":"d1","currency":"EUR","total":100000}`                 |
| GET /invoices/inv1          | All roles can read the balance and approved flag.                                           |
| POST /invoices/inv1/approve | Risk session, no body.                                                                      |
| POST /payments              | `{"id":"tx1","reference":"inv1","iban":"NL02DEBTOR000001","currency":"EUR","amount":70000}` |
| POST /statements            | Send the example below as application/xml                                                   |
| POST /quotes                | `{"principal":1000000,"feeBps":200,"annualBps":800,"days":30}`                              |

The following statement replays tx1 and pays the remaining 30,000 cents with tx2.

```xml
<statement>
  <payment id="tx1" reference="inv1" iban="NL02DEBTOR000001" currency="EUR" amount="70000"/>
  <payment id="tx2" reference="inv1" iban="NL02DEBTOR000001" currency="EUR" amount="30000"/>
</statement>
```

The importer accepts only this synthetic format, including attribute order and double quotes. It accepts 1–100 entries and up to 32,000 characters. It does not implement ISO 20022. The IBAN field checks shape and exact matching only. Quote calculations are separate from the invoice balance.

See the [test strategy and requirements](docs/test-strategy.md) for risks, expected results and limitations.

## Local request limits

Each client IP shares a limit of 300 requests per minute across all API routes, including health checks. The limiter runs before body parsing and database access. A rejected request returns HTTP 429 with a JSON error and a `Retry-After` delay in seconds. Counters live in the local server process and reset on restart. The limit leaves room for parallel test workers using the same loopback address.

The HTTP tests check the running server's rate headers and use a separate two-request limit to verify the rejection path without exhausting the shared test server's quota.
