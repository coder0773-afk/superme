# Amazon RDS certificate bundle

`rds-global-bundle.pem` lets the API, worker and migration task verify the database's TLS certificate (`DATABASE_SSL=true`, `NODE_EXTRA_CA_CERTS`). It is kept in the repository so the image build does not fetch it from the internet (SM-024).

- **Source:** https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
- **Fetched:** 2026-12-07
- **SHA-256:** `90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b`
- **Contents:** 114 certificates, all `OU=Amazon RDS` root CAs (3 for ap-south-1).

## Refreshing

AWS adds new root CAs ahead of rotations. Refresh when AWS announces one, or when the database certificate is moved to a CA that is not in this file (connections then fail with a certificate error):

```bash
curl -sSfLo apps/api/certs/rds-global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
sha256sum apps/api/certs/rds-global-bundle.pem
```

Update the date and checksum above in the same commit, so the change is reviewed like code.
