#!/usr/bin/env bash
# Runs migrations + security tests in a throwaway Postgres 15 container.
set -u
cd "$(dirname "$0")"
docker rm -f rumi-pg-test >/dev/null 2>&1
docker run -d --name rumi-pg-test -e POSTGRES_PASSWORD="$(od -An -tx1 -N12 /dev/urandom | tr -d ' \n')" postgres:15-alpine >/dev/null || exit 1
for i in $(seq 1 30); do docker exec rumi-pg-test pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
run() { docker exec -i rumi-pg-test psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
cat tests/00_stub_supabase.sql migrations/*.sql | run >/dev/null || { echo "MIGRATION FAILED"; docker rm -f rumi-pg-test >/dev/null; exit 1; }
run < tests/10_security.sql 2>&1 | sed -n 's/.*NOTICE:  //p; /FAIL\|ERROR\|PASSED/p'
code=${PIPESTATUS[0]}
docker rm -f rumi-pg-test >/dev/null
exit $code
