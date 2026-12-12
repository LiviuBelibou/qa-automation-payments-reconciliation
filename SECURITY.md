# Security policy

This project simulates invoice payments and reconciliation with synthetic data. Only the latest commit on `main` receives security fixes.

## Report a security issue

[Report a vulnerability privately through GitHub](https://github.com/LiviuBelibou/qa-automation-payments-reconciliation/security/advisories/new). Keep sensitive details out of public issues, discussions and pull requests.

Include the affected commit, the component involved, the expected and observed behavior, and the potential impact. Use synthetic examples and redact logs. Never include credentials, real bank statements or customer data.

## Running the lab

Keep the API and PostgreSQL on localhost. Use an isolated, disposable database. The sample credentials are public, and the API has no authentication. Do not expose either service to the internet or connect the tests to a production database.
