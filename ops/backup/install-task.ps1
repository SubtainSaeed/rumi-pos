<#
  Registers the Windows scheduled task "RUMI POS backup": every 6 hours, runs as the current user (no stored password),
  catches up after the laptop was off/asleep (StartWhenAvailable), retries 3x on failure, stops after 30 minutes.
  Remove with:  Unregister-ScheduledTask -TaskName 'RUMI POS backup' -Confirm:$false
#>
param([string]$TaskName = 'RUMI POS backup', [string]$BackupDir = "$env:USERPROFILE\Documents\RUMI Backups")
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'rumi-backup.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`" -BackupDir `"$BackupDir`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddHours(6) -RepetitionInterval (New-TimeSpan -Hours 6)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10) -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Encrypted RUMI POS cloud backup every 6 hours (365-day retention, Telegram alert on failure).' -Force | Out-Null
Write-Host "Scheduled '$TaskName' every 6 hours. Run it now with: Start-ScheduledTask -TaskName '$TaskName'"
