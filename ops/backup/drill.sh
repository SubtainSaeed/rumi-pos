#!/usr/bin/env bash
# Backup → restore drill against a throwaway Postgres + PostgREST (same API as Supabase's /rest/v1).
# Runs the real rumi-backup.ps1 and rumi-decrypt.ps1, then the Playwright restore test loads the result into the POS.
set -u
cd "$(dirname "$0")/../.."
D=ops/backup/.drill; rm -rf "$D"; mkdir -p "$D/out"
PW="$(od -An -tx1 -N12 /dev/urandom | tr -d ' \n')"; SECRET="$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')"
cleanup() { docker rm -f rumi-drill-pg rumi-drill-rest >/dev/null 2>&1; docker network rm rumi-drill >/dev/null 2>&1; }
cleanup; docker network create rumi-drill >/dev/null
docker run -d --name rumi-drill-pg --network rumi-drill -e POSTGRES_PASSWORD="$PW" postgres:15-alpine >/dev/null || exit 1
for i in $(seq 1 30); do docker exec rumi-drill-pg pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done; sleep 2
run() { docker exec -i rumi-drill-pg psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
cat supabase/tests/00_stub_supabase.sql supabase/migrations/*.sql | run >/dev/null || { echo "MIGRATION FAILED"; cleanup; exit 1; }
run < supabase/tests/10_security.sql >/dev/null 2>&1 || { echo "SEED FAILED"; cleanup; exit 1; }
echo "create role authenticator login password '$PW' noinherit; grant anon, authenticated to authenticator;" | run
docker run -d --name rumi-drill-rest --network rumi-drill -p 3999:3000 -e PGRST_DB_URI="postgres://authenticator:$PW@rumi-drill-pg:5432/postgres" \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:v12.2.3 >/dev/null || { cleanup; exit 1; }
for i in $(seq 1 30); do curl -s -o /dev/null http://localhost:3999/ && break; sleep 1; done
TOKEN=$(node -e "const c=require('crypto'),b=o=>Buffer.from(JSON.stringify(o)).toString('base64url');const h=b({alg:'HS256',typ:'JWT'}),p=b({sub:'44444444-4444-4444-4444-444444444444',role:'authenticated',aal:'aal1',exp:Math.floor(Date.now()/1000)+3600});console.log(h+'.'+p+'.'+c.createHmac('sha256','$SECRET').update(h+'.'+p).digest('base64url'))")
# expected figures straight from the database
run -t -A -c "select json_build_object('orders',(select count(*) from orders),'paid',(select coalesce(sum(total),0) from orders where status='paid'),'purchases',(select count(*) from purchases),'shifts',(select count(*) from shifts))" > "$D/expected.json"
WD="$(cygpath -w "$PWD/$D" 2>/dev/null || echo "$PWD/$D")"
export RUMI_BACKUP_TEST_TOKEN="$TOKEN" RUMI_BACKUP_PASSPHRASE="drill-passphrase-$PW"
powershell -NoProfile -ExecutionPolicy Bypass -Command "
  \$ErrorActionPreference='Stop'
  [pscustomobject]@{ Url='https://drill.supabase.co'; AnonKey='anon'; Email='x'; Password=(ConvertTo-SecureString 'x' -AsPlainText -Force);
    Passphrase=(ConvertTo-SecureString \$env:RUMI_BACKUP_PASSPHRASE -AsPlainText -Force); TelegramToken=\$null; TelegramChatId='' } | Export-Clixml '$WD\secrets.xml'
  New-Item -ItemType File '$WD\out\rumi-backup-old.rumibak' | Out-Null; (Get-Item '$WD\out\rumi-backup-old.rumibak').LastWriteTime = (Get-Date).AddDays(-400)
  New-Item -ItemType File '$WD\out\rumi-backup-keep.rumibak' | Out-Null; (Get-Item '$WD\out\rumi-backup-keep.rumibak').LastWriteTime = (Get-Date).AddDays(-300)
" || { echo "SETUP FAILED"; cleanup; exit 1; }
powershell -NoProfile -ExecutionPolicy Bypass -File ops/backup/rumi-backup.ps1 -BackupDir "$WD\out" -SecretsFile "$WD\secrets.xml" -RestBase http://localhost:3999 || { echo "BACKUP FAILED"; cat "$D/out/backup-log.txt"; cleanup; exit 1; }
F=$(ls "$D/out"/rumi-backup-2*.rumibak | head -1)
[ -f "$D/out/rumi-backup-old.rumibak" ] && { echo "FAIL retention: 400-day file not removed"; cleanup; exit 1; }
[ -f "$D/out/rumi-backup-keep.rumibak" ] || { echo "FAIL retention: 300-day file removed"; cleanup; exit 1; }
echo "ok - retention keeps 300-day file, removes 400-day file"
grep -q '"orders":\[' "$F" && { echo "FAIL: backup is not encrypted"; cleanup; exit 1; }
echo "ok - backup file is encrypted ($(wc -c < "$F") bytes)"
FW="$(cygpath -w "$PWD/$F")"
powershell -NoProfile -ExecutionPolicy Bypass -File ops/backup/rumi-decrypt.ps1 -In "$FW" -Out "$WD\restore.json" >/dev/null || { echo "DECRYPT FAILED"; cleanup; exit 1; }
echo "ok - decrypted with passphrase"
cp "$F" "$D/tampered.rumibak"; printf '\x00' | dd of="$D/tampered.rumibak" bs=1 seek=100 conv=notrunc 2>/dev/null
RUMI_BACKUP_PASSPHRASE=wrong-pass powershell -NoProfile -ExecutionPolicy Bypass -File ops/backup/rumi-decrypt.ps1 -In "$FW" -Out "$WD\x.json" >/dev/null 2>&1 && { echo "FAIL: wrong passphrase accepted"; cleanup; exit 1; }
echo "ok - wrong passphrase refused"
powershell -NoProfile -ExecutionPolicy Bypass -File ops/backup/rumi-decrypt.ps1 -In "$(cygpath -w "$PWD/$D/tampered.rumibak")" -Out "$WD\x.json" >/dev/null 2>&1 && { echo "FAIL: tampered file accepted"; cleanup; exit 1; }
echo "ok - tampered file refused"
OK=$(run -t -A -c "select count(*) from backup_runs where ok and detail like 'rumi-backup-%'")
[ "$OK" -ge 1 ] && echo "ok - run recorded in backup_runs (owner dashboard)" || { echo "FAIL: run not recorded"; cleanup; exit 1; }
# failure path: server unreachable → exit 1, logged, (Telegram alert when configured)
powershell -NoProfile -ExecutionPolicy Bypass -File ops/backup/rumi-backup.ps1 -BackupDir "$WD\out" -SecretsFile "$WD\secrets.xml" -RestBase http://localhost:3998 >/dev/null 2>&1 && { echo "FAIL: unreachable server not reported"; cleanup; exit 1; }
grep -q FAILED "$D/out/backup-log.txt" && echo "ok - failure exits 1 and is logged"
cleanup
echo "BACKUP DRILL PASSED — now: RESTORE_DRILL=1 npx playwright test -g 'restore drill'"
