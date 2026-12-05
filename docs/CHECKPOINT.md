# Implementation checkpoint (keep short; update at every checkpoint)

Rollback: `git checkout cp0-local-only` = v1 local-only POS (live on GitHub Pages).

| CP | Scope | Status |
|---|---|---|
| 0 | Rollback tag, audit (docs/SECURITY.md) | done |
| 1 | Local hardening: PIN lockout+PBKDF2, escape icons, CSP, idle lock | done (tag cp1) |
| 2 | Supabase schema/RLS/RPC/audit in `supabase/migrations`; `supabase/run-tests.sh` (54 checks pass) | done (tag cp2) |
| 3 | Purchases (`js/purchases.js`, IDB v2 store): heads, suppliers, invoices, till pay-outs in shift expected cash, expenses+profit in reports; 4 Playwright tests pass | done (tag cp3) |
| 4 | Sync (`js/sync.js`): IDB outbox (v3) → push_config then sync_push in 200-record batches, per-record fallback isolates bad rows, 401 refresh, Settings→Cloud sync; mocked-server test passes. Pull = CP6 | done (tag cp4) |
| 5 | QR menu `menu/` (artifact cd1e1ab2 files+photos, ids aligned to POS), AR default/EN, sauces/meal options, live price+sold-out from public_menu, place_online_order + status poll, PDPL consent; `menu/poster.html` A4 QR (`py ops/make_menu_qr.py <url>` regenerates); `menu/js/config.js` gets URL+anon key at CP9 | done (tag cp5) |
| 6 | `owner.html` (password+TOTP MFA, dash_summary: sales/expenses/profit/cash flow/shift diffs/backup age), `kitchen.html` (separate device, kitchen_tickets, no prices), POS 🛎 QR inbox → accept → held order + kitchen → pay at car → complete_online_order; local Kitchen staff role; migration 0004 (+5 DB checks) | done (tag cp6) |
| 7 | `ops/backup`: rumi-backup.ps1 (backup role, paged tables, AES-256+HMAC, 365d prune, record_backup_run, PII purge, Telegram on fail), setup-secrets (DPAPI), install-task (6h, StartWhenAvailable, verified+removed), rumi-decrypt; POS restores cloud format; drill.sh (PG+PostgREST) 7 checks + Playwright restore pass | done (tag cp7) |
| 8 | `js/import.js` in owner.html (MFA): CSV (auto , ; tab) + XLSX (built-in unzip), column auto-map, day-first/ISO/Excel-serial dates, impossible dates rejected, in-file + server de-dup (receipt no. or row hash), reconciliation vs old-POS total; 0005 refuses rows without ref | done (tag cp8) — test with the real export when available |
| 8b | Money (`js/money.js`, IDB v4 `ledger`, migration 0006): opening hours + business-day cut-off, Transfer payment, Talabat day sales (1/day, replace = void+new), Talabat payout (amount+fee ≤ owed), deposit / cash out / bank out, Sell-screen money bar (today by method, drawer, bank, Talabat due), shift expected cash − drawer moves (client+server), Danger zone removed; 68 DB checks + 13 Playwright pass | done (tag cp8b) |
| 8c | Staff + activity (`js/activity.js`, `js/audit.js`, IDB v5 `activity`, migration 0007): Super admin role (only super admins add/change/remove admins; keep ≥1 super), server accepts super/kitchen staff, Activity screen (who added/changed/removed menu, staff, settings + money events, never PIN hashes), entries synced to append-only audit_log via `activity_push` (dedupe by client id); 76 DB checks + 15 Playwright pass | done (tag cp8c) |
| 8d | Layout + menu + money bar + receipts: compact phone/tablet layout; one Kinza item, one-tap burgers (one-time device menu update, logged); bar = cash/card/drawer/bank; Talabat = one 'received' amount; purchase receipt photo (shrunk to 1280 px JPEG, IDB v6 `receipts`, add later if missing, uploaded insert-only to private bucket `receipts`, migration 0008) | done (tag cp8d) |
| 8e | Pralix go-live + multi-device: menu synced with Pralix; Settings → Start live use (clear test data, load Pralix 1–5 Dec, 37 heads); every connected device downloads staff/menu/settings/heads and this+last month's sales/purchases/money entries every ~15 s (migration 0009); new device joins from the login screen; admins get no shift prompt; drawer/bank balance only in Settings behind PIN | done (v20) |
| 9 | Provision Supabase + Cloudflare Pages, make repo private, retire GH Pages | Supabase live (Mumbai, ref pltoaispnylrkmkvnmjl): sign-ups off, TOTP on, 0001–0009 applied; owner/backup/cashier(till) linked, no kitchen account; staff subtain (super) / tayyab / saud (admin) live, default Admin off; next: Cloudflare |

Decisions: no supabase-js (plain fetch to PostgREST/Auth); polling for online orders (Realtime optional later);
money = integer baisa everywhere incl. SQL `bigint`.
