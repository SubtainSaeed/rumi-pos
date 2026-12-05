# Laptop backup (every 6 hours, encrypted, 365 days)

One-time, on the laptop (PowerShell, as the user who is normally logged in):
1. `powershell -ExecutionPolicy Bypass -File setup-secrets.ps1` — type the Supabase URL + anon key, the **backup** account e-mail/password, a backup passphrase (write it on paper!) and optionally a Telegram bot token + chat id.
2. `powershell -ExecutionPolicy Bypass -File install-task.ps1` — creates the task "RUMI POS backup" (every 6 h, catches up after sleep/shutdown, 3 retries).
3. `Start-ScheduledTask -TaskName 'RUMI POS backup'` then check `Documents\RUMI Backups\backup-log.txt` shows `OK`.

Files: `Documents\RUMI Backups\rumi-backup-YYYYMMDD-HHmm.rumibak` (encrypted). Copy the folder to a USB drive or Google Drive monthly.

Restore: `powershell -ExecutionPolicy Bypass -File rumi-decrypt.ps1 -In "<file>.rumibak"` → open the POS → Settings → Restore backup… → choose the `.json` → delete the `.json` afterwards.

Drill (developers): `bash ops/backup/drill.sh` then `RESTORE_DRILL=1 npx playwright test -g "restore drill"`.
