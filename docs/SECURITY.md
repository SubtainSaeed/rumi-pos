# RUMI POS — security audit & controls

## Audit of v1 (local-only, tag `cp0-local-only`, 2026-12-05)
| # | Finding | Severity | Fix |
|---|---|---|---|
| F1 | No limit on wrong PIN attempts (4-digit PIN = 10 000 guesses) | High | Lockout with growing delay after 5 failures (per device) |
| F2 | Category icon rendered without escaping (admin-only stored XSS) | Low | Escape everywhere |
| F3 | No Content-Security-Policy | Medium | CSP meta: self + Google Fonts + Supabase project only |
| F4 | PIN hash = SHA-256 with a global salt | Medium | PBKDF2-SHA256, per-user salt, 150k iterations (old hashes upgraded on next login) |
| F5 | Roles enforced only in the browser | High (once data is shared) | Server-side RLS + RPC checks (below) |
| F6 | Backup file is plaintext (sales, staff hashes) | Medium | Laptop backups are AES-256 encrypted; manual download stays the owner's responsibility |
| F7 | No auto-lock of an unattended till | Medium | Auto-lock after 10 min idle |
| F8 | Data only on one device | Availability | Cloud sync + 6-hourly encrypted backups |
| — | Secrets in repo | None found | `git grep` scan clean; secrets never committed |

## Cloud design (Supabase)
- **Deny by default**: RLS enabled on every table; `anon` and `authenticated` have no table privileges except what is granted explicitly.
- **Roles** (`staff_devices.role`): `owner` (MFA required, AAL2), `cashier` (till device), `kitchen` (read tickets, change kitchen status only). Roles are stored server-side; the JWT alone never grants a role.
- **Financial writes only through RPCs** (`security definer`, fixed `search_path`): the server recomputes line totals, discount, VAT and payment sums from integer baisa and rejects mismatches. Idempotent by client UUID.
- **Immutable audit trail**: `audit_log` is append-only (no UPDATE/DELETE for anyone; trigger blocks it). Paid orders and purchases cannot be edited, only voided/refunded through RPCs that log who, when and why.
- **Public endpoint** (QR orders): `anon` may only call `place_online_order` and read `public_menu`. Server prices the cart from the menu table (client prices ignored), validates sizes/phone/plate, rate-limits per phone and globally, and requires the privacy consent flag.
- **Secrets**: only the public anon key is shipped to browsers. The service key is never in the repo or browser; the laptop backup uses a read-only `backup_reader` login whose password is stored with Windows DPAPI.

## Oman Personal Data Protection Law (Royal Decree 6/2022 + Executive Regulations)
Not legal advice. Controls implemented:
- **Consent + notice** (Arabic/English) before a customer submits name, phone and car plate. Collected only for preparing and handing over the order.
- **Minimisation & retention**: customer details on online orders are erased automatically after 90 days (sales totals are kept).
- **Data subject requests**: the owner can find and erase a customer's details by phone number.
- **Security & breach**: access control, encryption in transit (HTTPS) and in backups, audit log. A breach must be reported to the Ministry (MTCIT) and affected people promptly.
- **Cross-border transfer**: the Supabase free tier is hosted outside Oman (nearest region: Mumbai). Check with the Ministry/regulations whether this transfer of customer contact data needs a notice or approval. If it isn't allowed, turn off phone capture for online orders.

## Implemented & verified (2026-12-05)
| Control | Where | Verified by |
|---|---|---|
| Deny-by-default RLS, no client table writes, anon limited to 2 functions + public menu views | migrations 0001–0004 | `supabase/run-tests.sh` (60+ checks) |
| Owner data needs MFA (aal2) — enforced in the database, not only the UI | `require_role`, `is_owner_mfa`; `owner.html` TOTP enrol/verify | DB test "owner without MFA refused"; Playwright owner test |
| Server-side money validation (lines, discount, VAT, payments, change) + immutable paid orders | `order_check`, `sync_push` | DB tests (underpayment, total tamper, edit after paid) |
| QR orders priced by the server, rate-limited, consent required | `place_online_order` | DB tests + Playwright QR test |
| Kitchen sees no prices/payments; cannot write sales | `kitchen_tickets`, `kitchen_set` | DB + Playwright kitchen tests |
| PIN rate limiting (5 tries → lockout), PBKDF2-SHA256 100k | `ctx.js` | Playwright PIN test |
| Encrypted backups (AES-256-CBC + HMAC-SHA256, PBKDF2 200k), tamper/wrong-pass refused, 365-day retention, restore into POS | `ops/backup` | `ops/backup/drill.sh` + Playwright restore drill |
| Secrets: none in repo; browser holds only the public anon key; laptop secrets DPAPI-encrypted per Windows user | `setup-secrets.ps1` | review |

**Residual risks / follow-ups**
- The till's device account is a long-lived refresh token in the tablet's browser storage. If a tablet is lost: Supabase → Authentication → sign the till user out / change its password.
- Till-recorded unit prices are checked for arithmetic, not against the menu (staff may legitimately sell at the tablet's price). Discounts and voids are audited with staff name.
- `orders.staff_name` comes from the till PIN login, not from Supabase identity (one shared till account per device).
