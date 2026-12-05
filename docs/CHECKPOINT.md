# Implementation checkpoint (keep short; update at every checkpoint)

Rollback: `git checkout cp0-local-only` = v1 local-only POS (live on GitHub Pages).

| CP | Scope | Status |
|---|---|---|
| 0 | Rollback tag, audit (docs/SECURITY.md) | done |
| 1 | Local hardening: PIN lockout+PBKDF2, escape icons, CSP, idle lock | done (tag cp1) |
| 2 | Supabase schema/RLS/RPC/audit in `supabase/migrations`; `supabase/run-tests.sh` (54 checks pass) | done (tag cp2) |
| 3 | Purchases (`js/purchases.js`, IDB v2 store): heads, suppliers, invoices, till pay-outs in shift expected cash, expenses+profit in reports; 4 Playwright tests pass | done (tag cp3) |
| 4 | Sync (`js/sync.js`): IDB outbox (v3) → push_config then sync_push in 200-record batches, per-record fallback isolates bad rows, 401 refresh, Settings→Cloud sync; mocked-server test passes. Pull = CP6 | done (tag cp4) |
| 5 | QR menu (`menu/`) from artifact cd1e1ab2…, AR default/EN, order RPC, QR poster | todo |
| 6 | Owner dashboard, kitchen role, online-order acceptance | todo |
| 7 | Laptop backup (`ops/backup`): DPAPI, AES, 6h task, 365d, Telegram, restore drill | todo |
| 8 | Historical import CSV/XLSX | blocked: need old POS export file |
| 9 | Provision Supabase + Cloudflare Pages, make repo private, retire GH Pages | needs user |

Decisions: no supabase-js (plain fetch to PostgREST/Auth); polling for online orders (Realtime optional later);
money = integer baisa everywhere incl. SQL `bigint`.
