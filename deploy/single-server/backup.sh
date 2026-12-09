#!/usr/bin/env bash
# Nightly database dump (run by superme-backup.timer, see setup.sh; or by hand: sudo /opt/superme/backup.sh).
#
# Dumps hold every account's personal data: they are readable by root only, kept 7 days on the server, and copied
# to BACKUP_BUCKET (if set) with server-side encryption. The bucket should block public access and expire old
# objects with a lifecycle rule (docs/ops/SINGLE_SERVER.md). Restore steps are in the same guide.
set -euo pipefail

cd "$(dirname "$0")"
DIR=/opt/superme/backups
install -d -m 700 "$DIR"
TS=$(date -u +%Y%m%dT%H%M%SZ)
FILE="$DIR/superme-$TS.dump"

umask 077
docker compose exec -T postgres pg_dump -U superme -d superme --format=custom > "$FILE"
[ -s "$FILE" ] || { echo "backup is empty"; rm -f "$FILE"; exit 1; }
echo "dumped $(du -h "$FILE" | cut -f1) to $FILE"

BUCKET=$(grep -E '^BACKUP_BUCKET=' .env | cut -d= -f2- || true)
if [ -n "$BUCKET" ]; then
  if command -v aws >/dev/null; then
    aws s3 cp "$FILE" "s3://$BUCKET/db/$(basename "$FILE")" --sse AES256 --only-show-errors
    echo "copied to s3://$BUCKET/db/"
  else
    echo "BACKUP_BUCKET is set but the AWS CLI is not installed: local copy only" >&2
    exit 1
  fi
fi

find "$DIR" -name 'superme-*.dump' -mtime +7 -delete
