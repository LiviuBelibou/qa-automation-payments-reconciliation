CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('client','debtor')),
  iban TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL REFERENCES parties(id),
  debtor TEXT NOT NULL REFERENCES parties(id),
  currency TEXT NOT NULL CHECK (currency IN ('EUR','PLN')),
  total INTEGER NOT NULL CHECK (total > 0),
  balance INTEGER NOT NULL CHECK (balance BETWEEN 0 AND total),
  CHECK (client <> debtor)
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  iban TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('EUR','PLN')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  invoice TEXT REFERENCES invoices(id),
  allocated INTEGER NOT NULL CHECK (allocated BETWEEN 0 AND amount),
  reason TEXT NOT NULL CHECK (reason IN ('matched','unknown_invoice','wrong_iban','wrong_currency')),
  CHECK ((reason = 'matched' AND invoice IS NOT NULL AND invoice = reference)
      OR (reason <> 'matched' AND invoice IS NULL AND allocated = 0))
);
CREATE INDEX IF NOT EXISTS payments_invoice ON payments(invoice);

CREATE TABLE IF NOT EXISTS invoice_approvals (
  invoice TEXT PRIMARY KEY REFERENCES invoices(id) ON DELETE CASCADE,
  approved_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
