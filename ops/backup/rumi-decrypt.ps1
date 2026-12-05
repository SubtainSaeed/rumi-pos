<#
  Decrypts a .rumibak file into the JSON that POS Settings → "Restore backup…" accepts.
  Usage:  powershell -File rumi-decrypt.ps1 -In "...\rumi-backup-20261205-1200.rumibak" [-Out restore.json]
  Asks for the backup passphrase (or uses the one saved by setup-secrets.ps1 on this PC with -UseSaved).
#>
[CmdletBinding()]
param([Parameter(Mandatory)] [string]$In, [string]$Out = '', [switch]$UseSaved,
      [string]$SecretsFile = "$env:LOCALAPPDATA\RumiBackup\secrets.xml")
$ErrorActionPreference = 'Stop'
function Get-Plain([System.Security.SecureString]$s) {
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
$pass = if ($UseSaved) { Get-Plain (Import-Clixml $SecretsFile).Passphrase } elseif ($env:RUMI_BACKUP_PASSPHRASE) { $env:RUMI_BACKUP_PASSPHRASE } else { Get-Plain (Read-Host 'Backup passphrase' -AsSecureString) }
$all = [IO.File]::ReadAllBytes($In)
if ([Text.Encoding]::ASCII.GetString($all, 0, 7) -ne 'RUMIBK1' -or $all.Length -lt 7 + 32 + 16 + 32) { throw 'Not a RUMI backup file.' }
function Get-Slice([byte[]]$a, [int]$start, [int]$len) { $r = New-Object byte[] $len; [Array]::Copy($a, $start, $r, 0, $len); return ,$r }
$salt = Get-Slice $all 7 16; $iv = Get-Slice $all 23 16
$mac = Get-Slice $all ($all.Length - 32) 32
$kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes($pass, $salt, 200000, [Security.Cryptography.HashAlgorithmName]::SHA256)
$encKey = $kdf.GetBytes(32); $macKey = $kdf.GetBytes(32)
$calc = (New-Object Security.Cryptography.HMACSHA256(, $macKey)).ComputeHash($all, 0, $all.Length - 32)
$diff = 0; for ($i = 0; $i -lt 32; $i++) { $diff = $diff -bor ($calc[$i] -bxor $mac[$i]) }
if ($diff -ne 0) { throw 'Wrong passphrase or the file is damaged (integrity check failed).' }
$aes = [Security.Cryptography.Aes]::Create(); $aes.Key = $encKey; $aes.IV = $iv; $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'
$plain = $aes.CreateDecryptor().TransformFinalBlock($all, 39, $all.Length - 39 - 32)
if (-not $Out) { $Out = [IO.Path]::ChangeExtension($In, '.json') }
[IO.File]::WriteAllBytes($Out, $plain)
Write-Host "Decrypted to $Out — open the POS, Settings → Restore backup… and choose this file. Delete it afterwards."
