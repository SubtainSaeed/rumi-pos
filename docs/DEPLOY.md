# Go-live runbook (0 OMR: Supabase Free + Cloudflare Pages Free)

The current site (GitHub Pages) keeps working until step 5 passes. Rollback at any time: `git checkout <tag>` (cp0…cp8).

## 1. Supabase project — you
1. supabase.com → New project → name `rumi-pos`, region **Mumbai (ap-south-1)** (closest to Oman), **Free** plan. You type the database password (store it in your password manager).
2. Authentication → Providers → Email: **turn OFF "Allow new users to sign up"**. Authentication → Multi-Factor: TOTP enabled.
3. Authentication → Users → Add user (auto-confirm) ×4: owner, till, kitchen, backup e-mails with strong passwords.
4. SQL Editor → run, in order: `supabase/migrations/0001_core.sql`, `0002_rpc.sql`, `0003_seed.sql`, `0004_kitchen.sql`, `0005_import_guard.sql`, `0006_money.sql`, `0007_staff_activity.sql`, `0008_receipts.sql`, `0009_device_history.sql`, then `supabase/setup/link-users.sql` (edit the e-mails first).
5. Project Settings → API: copy **Project URL** and **anon public** key (never the service_role key).

## 2. Connect the apps — Claude can do this once you share the URL + anon key (both are public by design)
- Put them in `menu/js/config.js`, commit, push.
- Till tablet: POS → Settings → Cloud sync → Connect (till e-mail/password typed by you). History uploads automatically.
- Owner: open `/owner.html`, sign in, scan the authenticator QR (Google/Microsoft Authenticator).
- Kitchen tablet: open `/kitchen.html`, sign in with the kitchen account.

## 3. Cloudflare Pages — you (authorisation)
Workers & Pages → Create → Pages → Connect to Git → `SubtainSaeed/rumi-pos`, branch `main`, framework **None**, build command **empty**, output directory **/**. Security headers come from `_headers`.
Then: `py ops/make_menu_qr.py https://<project>.pages.dev/menu/` → commit → print `menu/poster.html`.

## 4. Laptop backup — you (secrets)
`ops/backup/README.md`: setup-secrets.ps1 → install-task.ps1 → run once → owner dashboard shows "Laptop backup OK".
Telegram (optional): talk to @BotFather → /newbot → token; send your bot a message, get chat id from `https://api.telegram.org/bot<token>/getUpdates`.

## 5. Acceptance (before retiring GitHub Pages)
Sell + pay on the Cloudflare URL · Sync shows "Waiting to send: 0" · QR order from a phone → accept → kitchen tablet → pay → owner dashboard figures match the till's Reports · laptop backup OK · decrypt + restore on a spare browser profile matches.

## 6. Retire GitHub Pages and make the repo private — you (irreversible for the free plan)
GitHub → Settings → Pages → Unpublish; Settings → General → Change visibility → Private. (Free GitHub cannot serve Pages from a private repo — that is why this is last.) Cloudflare keeps deploying from the private repo.
