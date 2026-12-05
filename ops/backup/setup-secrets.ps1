<#
  One-time setup on the backup laptop. YOU type the values; they are stored encrypted with Windows DPAPI
  (readable only by this Windows user on this PC) in %LOCALAPPDATA%\RumiBackup\secrets.xml.
  Needs: Supabase project URL + anon key, the "backup" account email/password, a backup passphrase
  (write it on paper and keep it safe — without it the backups cannot be opened), optional Telegram bot token + chat id.
#>
$ErrorActionPreference = 'Stop'
$dir = "$env:LOCALAPPDATA\RumiBackup"; New-Item -ItemType Directory -Force -Path $dir | Out-Null
$url = Read-Host 'Supabase project URL (https://xxxx.supabase.co)'
if ($url -notmatch '^https://[a-z0-9-]+\.supabase\.co/?$') { throw 'That does not look like a Supabase project URL.' }
$s = [ordered]@{
  Url = $url.TrimEnd('/')
  AnonKey = Read-Host 'Supabase anon (public) key'
  Email = Read-Host 'Backup account email'
  Password = Read-Host 'Backup account password' -AsSecureString
  Passphrase = Read-Host 'Backup passphrase (min 12 characters)' -AsSecureString
  TelegramToken = $null; TelegramChatId = ''
}
$p2 = Read-Host 'Type the backup passphrase again' -AsSecureString
$plain = { param($x) $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($x); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) } }
if ((& $plain $s.Passphrase) -ne (& $plain $p2)) { throw 'The passphrases do not match.' }
if ((& $plain $s.Passphrase).Length -lt 12) { throw 'Use at least 12 characters for the passphrase.' }
$tg = Read-Host 'Telegram bot token for failure alerts (Enter to skip)' -AsSecureString
if ((& $plain $tg).Length) { $s.TelegramToken = $tg; $s.TelegramChatId = Read-Host 'Telegram chat id' }
[pscustomobject]$s | Export-Clixml -Path "$dir\secrets.xml"
icacls "$dir\secrets.xml" /inheritance:r /grant:r "${env:USERNAME}:(R,W)" | Out-Null
Write-Host "Saved to $dir\secrets.xml (DPAPI-encrypted, this user only). Next: run install-task.ps1"
