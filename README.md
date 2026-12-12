# Payments and reconciliation

What happens if a bank sends the same payment twice, or two payments arrive together? This Playwright project checks the API response and queries PostgreSQL independently to see what the application actually booked.

The lab uses a small Express service and synthetic data. It has no connection to a bank. Use only a disposable test database.

## Run locally

Use Node.js 24 and Docker Compose. From a fresh checkout, run the following in the project directory.

```sh
npm ci
npm run db:up
npm run check
npm run report -- playwright-report/api
```

Playwright starts the API on 127.0.0.1 port 3198 and shuts it down after the suite. No browser binaries or environment file are required. The database uses port 5448 and a named volume. Stop the container with `npm run db:down`. For an interactive API session, start the database and run `npm start` separately. Stop that session before running the suite.

| Command                | What it checks                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run quality`      | TypeScript, ESLint and Prettier                                                                   |
| `npm run test:offline` | Calls the service directly against in-memory SQLite. Omits HTTP and PostgreSQL locking.           |
| `npm run test:api`     | Sends HTTP requests, queries PostgreSQL and includes concurrent submissions.                      |
| `npm run check`        | Runs quality checks followed by both suites. The two suites share tests, so their counts overlap. |

The default connection is local. For an isolated replacement database, set `PAYMENTS_LAB_DATABASE_URL` for both server and tests. The service creates tables on startup. The test fixture deletes records belonging to its random test prefix. Never point it at a shared business database.

## Follow one invoice

A EUR 1,000 invoice starts with a balance of 100,000 cents. Two separate transfers of 70,000 cents arrive together. One transaction locks the invoice and allocates 70,000. The next sees 30,000 left and records 40,000 as unallocated credit. Which transfer arrives first is irrelevant. If both requests carry the same ID and identical data, the second is a replay and the invoice still has 30,000 outstanding.

Read the [concurrent payment tests](tests/payments.spec.ts), [allocation logic](src/service.ts) and [database constraints](src/schema.sql) together.

## API contract

Send JSON unless the table specifies XML. Successful submissions return HTTP 200. Validation failures return 400 and conflicting IDs or invalid party relationships return 409.

| Method and path  | Example payload                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------- |
| GET /health      | No body. Checks database connectivity.                                                      |
| POST /parties    | `{"id":"c1","role":"client","iban":"NL01CLIENT000001"}`                                     |
| POST /parties    | `{"id":"d1","role":"debtor","iban":"NL02DEBTOR000001"}`                                     |
| POST /invoices   | `{"id":"inv1","client":"c1","debtor":"d1","currency":"EUR","total":100000}`                 |
| POST /payments   | `{"id":"tx1","reference":"inv1","iban":"NL02DEBTOR000001","currency":"EUR","amount":70000}` |
| POST /statements | Send the example below as application/xml                                                   |
| POST /quotes     | `{"principal":1000000,"feeBps":200,"annualBps":800,"days":30}`                              |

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
