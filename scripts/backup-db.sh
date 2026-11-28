#!/usr/bin/env bash
# SSD Klinika — DB zaxira nusxasi (backup). Ishga tushirish: bash scripts/backup-db.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.local/bin:/usr/lib/postgresql/17/bin:/usr/lib/postgresql/16/bin:$PATH"
PGPORT="${PGPORT:-55434}"
mkdir -p "$ROOT/backups"
OUT="$ROOT/backups/ssd_klinika_$(date +%Y%m%d_%H%M%S).sql"
pg_dump -h 127.0.0.1 -p "$PGPORT" -U postgres -d ssd_klinika -f "$OUT"
# Oxirgi 20 ta backupni saqlab, eskisini o'chiramiz
ls -1t "$ROOT"/backups/ssd_klinika_*.sql 2>/dev/null | tail -n +21 | xargs -r rm -f
echo "✅ Backup: $OUT"
echo "   Tiklash: psql -h 127.0.0.1 -p $PGPORT -U postgres -d ssd_klinika -f <backup.sql>"
