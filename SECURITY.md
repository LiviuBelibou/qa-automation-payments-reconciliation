# Security policy

This project simulates invoice payments and reconciliation with synthetic data. Only the latest commit on `main` receives security fixes.

## Report a security issue

[Report a vulnerability privately through GitHub](https://github.com/LiviuBelibou/qa-automation-payments-reconciliation/security/advisories/new). Keep sensitive details out of public issues, discussions and pull requests.

Include the affected commit, the component involved, the expected and observed behavior, and the potential impact. Use synthetic examples and redact logs. Never include credentials, real bank statements or customer data.

## Running the lab

Keep the API and PostgreSQL on localhost. Use an isolated, disposable database. The database credentials are public. The API requires three distinct, randomly generated role keys. Treat both keys and bearer tokens as secrets. To rotate keys, stop the server, generate new keys and restart. In-memory sessions expire after 15 minutes or on restart. The lab uses shared team identities on local HTTP. It provides no individual accountability or tenant isolation. Do not expose either service to the internet or connect the tests to a production database.
