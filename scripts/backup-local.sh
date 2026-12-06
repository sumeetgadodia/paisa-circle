#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
backup_path="backups/paisacircle-$(date +%Y%m%d-%H%M%S).dump"
umask 077
docker exec supabase_db_paisacircle pg_dump -U postgres -d postgres -Fc --schema=public --schema=auth --schema=storage > "$backup_path"
receipt_path="${backup_path%.dump}-receipts.tar.gz"
docker exec supabase_storage_paisacircle tar -C /mnt -czf - . > "$receipt_path"
printf 'Local database backup created: %s\n' "$backup_path"
printf 'Local receipt archive created: %s\n' "$receipt_path"
printf 'These contain private auth, expense and receipt data. Keep both files private and restore together.\n'
