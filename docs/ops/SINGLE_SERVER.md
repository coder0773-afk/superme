# Single-server deployment (staging / beta)

This runs the whole app on one EC2 instance with Docker Compose. It is for
staging or a small beta, not the production launch (see "Trade-offs" below).
The full AWS architecture in `infra/terraform` stays the production path.

```text
Internet ──443/80──> Caddy (HTTPS, Let's Encrypt) ──> web (Next.js) ──> api (NestJS)
                                                                     └> worker (BullMQ)
                                    postgres 17 + redis 7 (internal network only)
```

Files: `deploy/single-server/` (compose.yml, Caddyfile, env.example, setup.sh,
update.sh, backup.sh) and `.github/workflows/images-single-server.yml`.

Current server: `Superme`, t3.micro (1 GB RAM, x86_64), Sydney
(`ap-southeast-2`), public IP 3.107.31.228.

---

## 1. AWS console setup (once)

### 1.1 Fixed IP address
EC2 → Elastic IPs → Allocate → Associate it with the instance. Without this the
IP changes when the instance stops, and the HTTPS address changes with it.
Your site address is the IP with dashes plus `.sslip.io`, e.g.
`3-107-31-228.sslip.io` (sslip.io is a public DNS service that maps the name
to the IP; no domain needed).

### 1.2 Security group (`launch-wizard-1`)
Inbound rules, exactly:

| Port | Source | Why |
|---|---|---|
| 443 | 0.0.0.0/0 | HTTPS |
| 80 | 0.0.0.0/0 | Let's Encrypt check and redirect to HTTPS |
| 22 | **My IP** only | SSH |

Never open 5432, 6379, 3000 or 4000. Those services aren't published by
compose, but the security group is the second lock.

### 1.3 Instance role (for email and backups)
IAM → Roles → Create role → EC2. Add this inline policy (replace the account
ID and bucket name):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["ses:SendEmail", "ses:SendRawEmail"],
      "Resource": "arn:aws:ses:ap-southeast-2:<ACCOUNT_ID>:identity/*" },
    { "Effect": "Allow", "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::<BACKUP_BUCKET>/db/*" }
  ]
}
```

EC2 → instance → Actions → Security → Modify IAM role → pick it.

The containers reach the role through the instance metadata service, which
needs a hop limit of 2 (run once from AWS CloudShell):

```sh
aws ec2 modify-instance-metadata-options --region ap-southeast-2 \
  --instance-id i-06b76b3ecbd6afbde --http-tokens required --http-put-response-hop-limit 2
```

Trade-off: every container on the box can then use the role. That is why the
role only gets "send email" and "write backups", nothing else.

### 1.4 Email (SES, Sydney)
SES → Identities → Create identity → Email address (your sender) → click the
link in the confirmation email. A new account is in the **SES sandbox**: it
can only send to verified addresses, so also verify each tester's address, or
request production access (SES → Account dashboard). Codes from a personal
sender often land in spam.

### 1.5 Backup bucket (optional but recommended)
S3 → Create bucket in `ap-southeast-2`, keep "Block all public access" on,
default encryption on. Add a lifecycle rule to delete `db/` objects after
30 days.

### 1.6 Cloudflare Turnstile
In the Turnstile widget settings, add the hostname `3-107-31-228.sslip.io`.
You need its site key (public) and secret key.

## 2. GitHub setup (once)

Repository → Settings → Secrets and variables → Actions → **Variables**:

| Variable | Value |
|---|---|
| `SINGLE_SERVER_SITE_URL` | `https://3-107-31-228.sslip.io` |
| `SINGLE_SERVER_TURNSTILE_SITE_KEY` | your Turnstile site key |

These are baked into the web image at build time (they are public values).

Create a token the server uses to pull images: GitHub → Settings → Developer
settings → Personal access tokens (classic) → scope `read:packages` only.

## 3. Build the images

Actions → **Images (single server)** → Run workflow (branch `main`). It builds
the api and web images for x86_64, scans them (fails on fixable HIGH/CRITICAL
issues) and pushes them to `ghcr.io/coder0773-afk/superme-{api,web}:<commit-sha>`.
The run summary prints the exact update command to use.

## 4. Prepare the server (once)

From your computer (in the repo folder):

```sh
scp -i <key.pem> -r deploy/single-server ec2-user@3.107.31.228:~/
ssh -i <key.pem> ec2-user@3.107.31.228        # Ubuntu AMIs use "ubuntu@"
sudo bash ~/single-server/setup.sh
```

`setup.sh` installs Docker and Compose, adds 2 GB of swap (needed on 1 GB of
RAM), installs the files into `/opt/superme`, creates `/opt/superme/.env`
with fresh random passwords and keys, and sets up a nightly backup timer. It
opens no ports.

Fill in the rest of the settings:

```sh
sudo nano /opt/superme/.env
```

| Key | Value |
|---|---|
| `SITE_HOST` | `3-107-31-228.sslip.io` |
| `TURNSTILE_SECRET` | Turnstile secret key |
| `ANTHROPIC_API_KEY` | optional; empty = rule-based drafts |
| `EMAIL_FROM` | `Super Me <the-verified-sender@...>` |
| `BACKUP_BUCKET` | bucket name, or empty for local-only backups |

Leave the generated secrets alone. `.env` is readable by root only; never
commit or paste it anywhere.

Log in to the image registry (stored for root, which runs the updates):

```sh
sudo docker login ghcr.io -u coder0773-afk     # paste the read:packages token
```

## 5. Release

```sh
sudo /opt/superme/update.sh <40-character commit sha>
```

It records the running version for rollback, starts Postgres and Redis, runs
the database migrations, starts everything, waits for health checks, then
checks `/api/healthz`, `/api/v1/health` and that the internal purge route is
blocked. The first run also gets the HTTPS certificate (needs ports 80/443
open and the sslip.io name pointing at the instance).

Example profile data (optional, first release only):

```sh
cd /opt/superme && sudo docker compose --profile tools run --rm seed
```

Open `https://3-107-31-228.sslip.io`.

### Rollback

```sh
cat /opt/superme/.env.previous                  # the previous sha
sudo /opt/superme/update.sh <that sha>
```

Migrations aren't undone; they are written to work with the previous release
(see `docs/ops/ROLLBACK.md`).

### Own domain and `www`

Point the domain's A record at the Elastic IP, add the domain (and `www.`) to
the Turnstile widget's hostnames, set the GitHub variable
`SINGLE_SERVER_SITE_URL` to `https://<domain>` and rebuild the images, then
set `SITE_HOST=<domain>` in `/opt/superme/.env` and run `update.sh`.

`www.<SITE_HOST>` answers with a permanent (301) redirect to the main address,
keeping the path and query. It gets its own certificate, so it needs a DNS
record too: a CNAME to the main domain, or an A record to the same IP.

`update.sh` doesn't copy files from the repo. When `Caddyfile` changes, copy
it over and recreate Caddy:

```sh
scp -i <key.pem> deploy/single-server/Caddyfile ec2-user@<ip>:~/
sudo install -m 644 ~/Caddyfile /opt/superme/Caddyfile
cd /opt/superme && sudo docker compose up -d --force-recreate caddy
```

## 6. Day-to-day

| Task | Command (in `/opt/superme`) |
|---|---|
| Status | `sudo docker compose ps` |
| Memory per service | `sudo docker stats --no-stream` |
| Logs | `sudo docker compose logs --tail 100 api` (or web, worker, caddy) |
| Restart one service | `sudo docker compose restart worker` |
| Backup now | `sudo systemctl start superme-backup` |
| Backup history | `journalctl -u superme-backup` and `ls backups/` |

Logs rotate at 10 MB × 3 files per container.

### Admin page (`/admin`)
Admins can see sign-up and usage numbers, search accounts by email or handle,
and suspend or restore an account. They see account and profile metadata only,
never profile content. Every view and action is written to the audit log.

The admin role can only be granted on the server; there is no button or API
for it. Sign in on the site once with the email, then:

```sh
cd /opt/superme
sudo docker compose run --rm api node dist/scripts/admin.js grant you@example.com
sudo docker compose run --rm api node dist/scripts/admin.js list
sudo docker compose run --rm api node dist/scripts/admin.js revoke you@example.com
```

Open `https://<your-site>/admin`. An admin sign-in lasts 12 hours for the
admin pages (the normal session continues); after that the page asks you to
sign in again. Admins can't suspend themselves or other admins.

### Backups and restore
Nightly at 20:30 UTC (06:30/07:30 Sydney): a `pg_dump` into
`/opt/superme/backups` (kept 7 days) and, if `BACKUP_BUCKET` is set, a copy to
S3. The S3 upload uses the AWS CLI on the host: Amazon Linux has it; on
Ubuntu install it with `sudo snap install aws-cli --classic`.

Restore (overwrites the current database — take a fresh backup first, and
test it on a separate server before you need it for real):

```sh
cd /opt/superme
sudo docker compose stop api worker web
sudo docker compose exec -T postgres pg_restore -U superme -d superme --clean --if-exists < backups/<file>.dump
sudo docker compose start api worker web
```

## 7. Trade-offs and limits

- **One machine.** If it stops, the site is down. Data since the last nightly
  backup can be lost if the disk is lost.
- **1 GB of RAM.** Idle use measured locally was ~270 MB across all services,
  with per-service limits and swap as a buffer. Not tested under load: watch
  `docker stats`, and move to t3.small (2 GB) if swap use grows.
- **No CDN or WAF.** Caddy limits request bodies to 256 KB and the app's own
  rate limits still apply, but there is no edge filtering.
- **Sydney.** Data is stored in Australia, and latency from India is higher
  than from Mumbai (`ap-south-1`). Check this against your privacy notice
  before real users sign up.
- **Same app, same security settings** as the AWS stack: secure cookies,
  CSRF origin checks, the internal purge route blocked at Caddy, internal
  services not reachable from the internet.

Use this for staging and a small beta. For the launch, use the Terraform
stack (`docs/ops/STAGING_SETUP.md`, `infra/README.md`).

## 8. What was verified, and what wasn't

Verified locally (Docker Desktop, `SITE_HOST=localhost`, production mode):
`update.sh` end to end and when run twice; all services healthy; smoke test
13/13 through Caddy's HTTPS; browser tests (example profile, sitemap, robots,
no browser API calls on a profile view) on desktop and mobile; purge route 404
for every spelling, even with the real secret; cross-origin POST 403;
oversized body 413; HTTP→HTTPS redirect; forged client-IP headers dropped;
internal ports not published; the backup dump and the restore commands in §6
(restore exit 0, data intact, services healthy afterwards).

Not verified until it runs on the real server: Let's Encrypt for sslip.io,
GHCR push and pull, `setup.sh` on Amazon Linux / Ubuntu, SES sending through
the instance role, the real Turnstile check and sign-in, S3 backup upload,
memory under real traffic.
