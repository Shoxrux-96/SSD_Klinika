#!/usr/bin/env bash
# openadmindata.org dan viloyat va tumanlarni lokal Postgres bazaga yuklaydi.
# Ishlatish: ./scripts/import-geo-openadmindata.sh
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DATABASE_URL:=postgres://postgres@127.0.0.1:55434/ssd_klinika}"
tmp=$(mktemp)
node scripts/import-geo-openadmindata.mjs > "$tmp"
psql "$DATABASE_URL" -f "$tmp" >/dev/null
rm -f "$tmp"
psql "$DATABASE_URL" -c "SELECT (SELECT COUNT(*) FROM geo_provinces) AS viloyat, (SELECT COUNT(*) FROM geo_districts) AS tuman;"
