<#
  RUMI POS — encrypted cloud backup (runs every 6 hours from Task Scheduler).
  1. Signs in to Supabase with the read-only "backup" account.
  2. Downloads every table (paged) into one JSON document, exactly as stored.
  3. Encrypts it (AES-256-CBC + HMAC-SHA256, key from the backup passphrase via PBKDF2-SHA256, 200k rounds).
  4. Writes  <BackupDir>\rumi-backup-YYYYMMDD-HHmm.rumibak  and deletes files older than 365 days.
  5. Records the run in the cloud (owner dashboard shows it) and erases QR customer details older than 90 days (PDPL).
  6. On any failure: sends a Telegram alert (if configured) and exits 1.
  Secrets live in %LOCALAPPDATA%\RumiBackup\secrets.xml, encrypted with Windows DPAPI for this Windows user only
  (create them with setup-secrets.ps1). Nothing secret is stored in the repository.
#>
[CmdletBinding()]
param(
  [string]$BackupDir = "$env:USERPROFILE\Documents\RUMI Backups",
  [string]$SecretsFile = "$env:LOCALAPPDATA\RumiBackup\secrets.xml",
  [int]$RetentionDays = 365,
  [string]$RestBase = ''          # test only: e.g. http://localhost:3000 (a local PostgREST)
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$logFile = Join-Path $BackupDir 'backup-log.txt'
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
function Write-Log([string]$m) { $line = "$(Get-Date -Format s)  $m"; Add-Content -Path $logFile -Value $line -Encoding UTF8; Write-Host $line }

function Get-Plain([System.Security.SecureString]$s) {
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

$secrets = $null
function Send-Alert([string]$text) {
  try {
    if ($secrets -and $secrets.TelegramToken -and $secrets.TelegramChatId) {
      $tok = Get-Plain $secrets.TelegramToken
      Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$tok/sendMessage" -TimeoutSec 20 `
        -Body @{ chat_id = $secrets.TelegramChatId; text = "RUMI backup: $text" } | Out-Null
    }
  } catch { Write-Log "Telegram alert failed: $($_.Exception.Message)" }
}

function Invoke-Utf8([string]$Method, [string]$Uri, [hashtable]$Headers, [string]$Body) {
  $p = @{ Method = $Method; Uri = $Uri; Headers = $Headers; UseBasicParsing = $true; TimeoutSec = 60 }
  if ($Body) { $p.Body = [Text.Encoding]::UTF8.GetBytes($Body); $p.ContentType = 'application/json; charset=utf-8' }
  $r = Invoke-WebRequest @p
  return @{ Text = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()); Headers = $r.Headers }
}

function Protect-Bytes([byte[]]$plain, [string]$pass) {
  $salt = New-Object byte[] 16; $iv = New-Object byte[] 16
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($salt); $rng.GetBytes($iv)
  $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes($pass, $salt, 200000, [Security.Cryptography.HashAlgorithmName]::SHA256)
  $encKey = $kdf.GetBytes(32); $macKey = $kdf.GetBytes(32)
  $aes = [Security.Cryptography.Aes]::Create(); $aes.Key = $encKey; $aes.IV = $iv
  $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'
  $cipher = $aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length)
  $ms = New-Object IO.MemoryStream
  foreach ($part in @([Text.Encoding]::ASCII.GetBytes('RUMIBK1'), $salt, $iv, $cipher)) { $ms.Write($part, 0, $part.Length) }
  $mac = (New-Object Security.Cryptography.HMACSHA256(, $macKey)).ComputeHash($ms.ToArray())
  $ms.Write($mac, 0, 32)
  return ,$ms.ToArray()
}

try {
  if (-not (Test-Path $SecretsFile)) { throw "No secrets file at $SecretsFile — run setup-secrets.ps1 first." }
  $secrets = Import-Clixml $SecretsFile   # DPAPI: only this Windows user on this PC can read it
  $url = $secrets.Url.TrimEnd('/')
  $anon = $secrets.AnonKey
  $rest = if ($RestBase) { $RestBase.TrimEnd('/') } else { "$url/rest/v1" }

  if ($RestBase -and $env:RUMI_BACKUP_TEST_TOKEN -and $RestBase -match '^http://(localhost|127\.0\.0\.1)(:\d+)?$') {
    $access = $env:RUMI_BACKUP_TEST_TOKEN   # local drill only
  } else {
    $login = Invoke-Utf8 'POST' "$url/auth/v1/token?grant_type=password" @{ apikey = $anon } `
      (@{ email = $secrets.Email; password = (Get-Plain $secrets.Password) } | ConvertTo-Json)
    $access = ($login.Text | ConvertFrom-Json).access_token
  }
  $h = @{ apikey = $anon; Authorization = "Bearer $access" }

  $tables = [ordered]@{ orders = 'id'; shifts = 'id'; purchases = 'id'; purchase_heads = 'id'; suppliers = 'id'; staff = 'id'; settings = 'key';
    menu_categories = 'id'; menu_items = 'id'; modifier_groups = 'id'; online_orders = 'id'; ledger = 'id'; import_batches = 'id'; audit_log = 'id'; backup_runs = 'id' }
  $parts = New-Object System.Collections.Generic.List[string]; $rows = 0; $counts = @()
  foreach ($t in $tables.Keys) {
    $chunks = New-Object System.Collections.Generic.List[string]; $from = 0; $page = 1000; $n = 0
    while ($true) {
      $r = Invoke-Utf8 'GET' "$rest/${t}?select=*&order=$($tables[$t]).asc&limit=$page&offset=$from" ($h + @{ Prefer = 'count=exact' })
      $inner = $r.Text.Trim(); $inner = $inner.Substring(1, $inner.Length - 2).Trim()   # strip [ ]
      if ($inner) { $chunks.Add($inner) }
      $total = [int](([string]$r.Headers['Content-Range']) -split '/')[-1]
      $from += $page
      if ($from -ge $total) { $n = $total; break }
    }
    $rows += $n; $counts += "$t=$n"
    $parts.Add("`"$t`":[" + ($chunks -join ',') + ']')
  }
  $json = '{"app":"rumi-cloud-backup","version":1,"exportedAt":"' + (Get-Date).ToUniversalTime().ToString('o') + '","tables":{' + ($parts -join ',') + '}}'
  $plain = [Text.Encoding]::UTF8.GetBytes($json)

  $enc = Protect-Bytes $plain (Get-Plain $secrets.Passphrase)
  $file = Join-Path $BackupDir ("rumi-backup-{0}.rumibak" -f (Get-Date -Format 'yyyyMMdd-HHmm'))
  [IO.File]::WriteAllBytes($file, $enc)
  if ((Get-Item $file).Length -ne $enc.Length) { throw 'written file size mismatch' }

  $old = Get-ChildItem $BackupDir -Filter 'rumi-backup-*.rumibak' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$RetentionDays) }
  $old | Remove-Item -Force
  $detail = "$([IO.Path]::GetFileName($file)) ($([math]::Round($enc.Length/1KB)) KB, $rows rows; $($counts -join ' ')); pruned $(@($old).Count)"

  Invoke-Utf8 'POST' "$rest/rpc/record_backup_run" $h (@{ p_ok = $true; p_rows = $rows; p_bytes = $enc.Length; p_detail = $detail } | ConvertTo-Json) | Out-Null
  try { Invoke-Utf8 'POST' "$rest/rpc/purge_customer_pii" $h '{"p_days":90}' | Out-Null } catch { Write-Log "PII purge failed: $($_.Exception.Message)" }
  Write-Log "OK $detail"
  exit 0
} catch {
  $msg = $_.Exception.Message
  Write-Log "FAILED $msg"
  Send-Alert "FAILED on $env:COMPUTERNAME at $(Get-Date -Format 'yyyy-MM-dd HH:mm'): $msg"
  try { if ($h) { Invoke-Utf8 'POST' "$rest/rpc/record_backup_run" $h (@{ p_ok = $false; p_rows = 0; p_bytes = 0; p_detail = $msg } | ConvertTo-Json) | Out-Null } } catch {}
  exit 1
}
