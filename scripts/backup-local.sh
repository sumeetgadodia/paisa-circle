#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
backup_path="backups/paisacircle-$(date +%Y%m%d-%H%M%S).dump"
umask 077
docker exec supabase_db_paisacircle pg_dump -U postgres -d postgres -Fc --schema=public --schema=auth > "$backup_path"
printf 'Local database backup created: %s\n' "$backup_path"
printf 'This contains private auth and expense data. Receipt blobs require a separate storage backup.\n'
