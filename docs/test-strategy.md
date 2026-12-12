# Test strategy and business rules

## Release criteria

Run the HTTP suite against PostgreSQL 17 with two Playwright workers and zero retries. Require every integration test to pass, including the two simultaneous request cases. Type checking, linting and formatting must also pass. The offline suite supplies faster feedback when Docker is unavailable. It strips the PostgreSQL row lock and deliberately skips the concurrency cases.

## Risk and requirement coverage

| ID  | Risk                                      | Required outcome                                                                                                           | Verification                                                     |
| --- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| R1  | Incorrect party receives an invoice       | A client and debtor must exist in the correct roles. IDs and account identifiers are unique.                               | [Party and invoice checks](../tests/payments.spec.ts)            |
| R2  | A transfer reduces the balance below zero | Allocate at most the outstanding balance. Preserve the difference as unallocated credit.                                   | [Boundary amounts and instalments](../tests/payments.spec.ts)    |
| R3  | Retries book cash twice                   | An identical transaction ID and payload return the original allocation. A changed payload with the same ID fails with 409. | [Retry and concurrent request checks](../tests/payments.spec.ts) |
| R4  | Cash is assigned to the wrong invoice     | Check reference, currency, then debtor IBAN. Hold mismatches with a reason and zero allocation.                            | [Hold and PLN checks](../tests/payments.spec.ts)                 |
| R5  | Partial statement import corrupts totals  | Roll back the batch on a conflicting payment ID. A valid unmatched transfer remains available for review.                  | [Statement rollback and replay](../tests/reconciliation.spec.ts) |
| R6  | Incorrect charges at rounding boundaries  | Compute fixed fee and simple interest separately, round each half up, then sum.                                            | [Independent expected values](../tests/quotes.spec.ts)           |
| R7  | Lost updates during parallel processing   | Two distinct payments must conserve cash. Simultaneous retries must produce a single row.                                  | [PostgreSQL locking group](../tests/payments.spec.ts)            |
| R8  | A team performs a restricted action       | Reject invalid sessions with 401 and disallowed writes with 403. Verify that database state is unchanged.                  | [Access tests](../tests/access.spec.ts)                          |
| R9  | A debtor payment bypasses Risk            | Pending invoices reject matching payments and roll back statements. Approving twice creates one approval.                  | [Approval tests](../tests/access.spec.ts)                        |
| R10 | A revoked or expired session still works  | Revocation affects only the current session. A controlled clock tests the exact expiry boundary.                           | [Session tests](../tests/access.spec.ts)                         |

## Independent checks

Amounts use integer cents or grosze in the range 1 to 1,000,000,000. No currency conversion occurs. For an invoice, total minus the sum of its allocations must equal its balance. A full balance means open, a zero balance means paid and an intermediate balance means partially paid. The status follows from the balance. No separate status field can drift.

Rates are integer basis points from 0 to 10,000. The day count is 0–365. Use an Actual/365 fixed denominator and the full principal. The service uses BigInt arithmetic. Tests use fixed expected amounts instead of calling the calculator to predict its own result.

For EUR 10,000 at 200 fee basis points and 800 annual basis points over 30 days, the fee is EUR 200.00. Interest equals 10,000 × 0.08 × 30 / 365, rounded to EUR 65.75. Total cost is EUR 265.75.

## Data flow

```mermaid
erDiagram
  PARTIES ||--o{ INVOICES : client
  PARTIES ||--o{ INVOICES : debtor
  INVOICES ||--o| INVOICE_APPROVALS : receives
  INVOICES o|--o{ PAYMENTS : receives
```

Each business request uses one transaction. Offline cases exercise the service and session logic directly. Only the HTTP suite verifies routing, authorization and response headers. Each test owns a unique prefix. SQL assertions run separately from the service after the response. Failed batch checks verify that the pre-existing payment survives and the first new allocation disappears.

## Investigation

For any failure record the commit, test name, runtime, synthetic inputs, expected and actual response, and relevant SQL rows before cleanup. Reproduce in isolation and with two workers. Record a defect only after confirming the discrepancy. Keep credentials and real financial records out of reports.

The lab covers single-invoice allocation. Refunds, reversals, manual resolution of held funds, real bank formats, individual user accounts and settlement across several invoices are outside this version.
