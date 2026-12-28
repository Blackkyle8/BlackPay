#!/usr/bin/env bash
# Runs the tests against DATABASE_URL, or a throwaway local Postgres.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${DATABASE_URL:-}" ]; then
  bin=${PG_BIN:-/usr/lib/postgresql/16/bin}
  dir=$(mktemp -d)
  port=${PGTEST_PORT:-54329}
  as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
  [ "$(id -u)" = 0 ] && chown postgres "$dir"
  as_pg "$bin/initdb" -D "$dir/data" -U postgres -A trust >/dev/null
  as_pg "$bin/pg_ctl" -D "$dir/data" -o "-p $port -k $dir" -l "$dir/log" -w start >/dev/null
  trap 'as_pg "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null; rm -rf "$dir"' EXIT
  export DATABASE_URL="postgres://postgres@127.0.0.1:$port/postgres"
fi
node --test --experimental-strip-types 'src/**/*.test.ts'
