<#
.SYNOPSIS
  Runs a coding harness, capturing stdout/stderr into agmon's logs/ folder
  while keeping the output visible on the console.

.EXAMPLE
  .\agmon.ps1 claude -p "explain this repo"
  .\agmon.ps1 opencode run "fix the tests"

.NOTES
  The meta file records the PID of THIS PowerShell process (wrapperPid); the
  backend binds the log to any harness process that is this PID or one of its
  descendants, so it also works when the real harness is a child node.exe.

  With stdout on a pipe, harnesses detect "not a TTY" and fall back to plain
  output; full interactive TUIs may render degraded.
#>
# No param() block: [Parameter()] attributes would make this an "advanced"
# script and the common parameters would swallow harness flags (`-p` matches
# -PipelineVariable). With plain $args everything is passed through intact.
if ($args.Count -lt 1) {
    Write-Error 'usage: agmon <harness> [args...]'
    exit 64
}
$Harness = [string]$args[0]
$HarnessArgs = @()
if ($args.Count -gt 1) { $HarnessArgs = @($args[1..($args.Count - 1)]) }

$ErrorActionPreference = 'Stop'

$agmonRoot = Split-Path -Parent $PSScriptRoot
$logsDir = Join-Path $agmonRoot 'logs'
if (-not (Test-Path $logsDir)) { New-Item -ItemType Directory -Path $logsDir | Out-Null }

$cmd = Get-Command $Harness -ErrorAction SilentlyContinue
if ($null -eq $cmd) {
    Write-Error "agmon: command '$Harness' not found in PATH."
    exit 127
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$logId = "$Harness-$stamp-$PID"
$logFile = Join-Path $logsDir "$logId.log"
$metaFile = Join-Path $logsDir "$logId.meta.json"

$meta = @{
    harness    = $Harness
    wrapperPid = $PID
    log        = "$logId.log"
    startedAt  = (Get-Date).ToUniversalTime().ToString('o')
    cwd        = (Get-Location).Path
} | ConvertTo-Json -Compress
[System.IO.File]::WriteAllText($metaFile, $meta)

Write-Host "[agmon] $Harness started, logging to $logFile" -ForegroundColor DarkGray

# Harnesses emit UTF-8; without this PowerShell decodes as the OEM codepage
# and accented characters turn into '?' in the log and on the console.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

# On PS 5.1 `2>&1` on a native exe wraps every stderr line in an ErrorRecord,
# which with EAP=Stop kills the wrapper on the first line. Tee-Object would
# write UTF-16 on PS 5.1, hence the explicit UTF-8 StreamWriter.
$ErrorActionPreference = 'Continue'
$writer = [System.IO.StreamWriter]::new($logFile, $true, [System.Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true

# Casting an ErrorRecord of a NativeCommandError to string yields the exception
# type name, not the stderr line the agent actually wrote.
function Format-AgmonLine($item) {
    if ($item -is [System.Management.Automation.ErrorRecord]) {
        if ($item.Exception -and $item.Exception.Message) { return $item.Exception.Message }
        return $item.ToString()
    }
    return "$item"
}

try {
    # Splatting an empty array passes no arguments, so this one call covers the
    # no-args case too; a truthiness test would drop a lone empty-string arg.
    & $Harness @HarnessArgs 2>&1 | ForEach-Object { $line = Format-AgmonLine $_; $writer.WriteLine($line); $line }
    exit $LASTEXITCODE
} finally {
    $writer.WriteLine("[agmon] process ended at $((Get-Date).ToString('o'))")
    $writer.Close()
}
