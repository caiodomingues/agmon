<#
.SYNOPSIS
  Adds `agmon`, `claude-mon`, `codex-mon`, `opencode-mon` and `kimi-mon`
  functions to your PowerShell $PROFILE (opt-in, idempotent).
#>
$marker = '# >>> agmon wrappers >>>'
$endMarker = '# <<< agmon wrappers <<<'
$wrapperPath = Join-Path $PSScriptRoot 'agmon.ps1'

$block = @"
$marker
function agmon { & '$wrapperPath' @args }
function claude-mon { & '$wrapperPath' claude @args }
function codex-mon { & '$wrapperPath' codex @args }
function opencode-mon { & '$wrapperPath' opencode @args }
function kimi-mon { & '$wrapperPath' kimi @args }
$endMarker
"@

if (-not (Test-Path $PROFILE)) {
    New-Item -ItemType File -Path $PROFILE -Force | Out-Null
}

$content = Get-Content $PROFILE -Raw
if ($content -and $content.Contains($marker)) {
    $pattern = [regex]::Escape($marker) + '[\s\S]*?' + [regex]::Escape($endMarker)
    $content = [regex]::Replace($content, $pattern, $block.TrimEnd())
    Set-Content -Path $PROFILE -Value $content -Encoding UTF8
    Write-Host "agmon: wrappers updated in $PROFILE"
} else {
    Add-Content -Path $PROFILE -Value "`n$block" -Encoding UTF8
    Write-Host "agmon: wrappers installed in $PROFILE"
}
Write-Host 'Open a new terminal (or run ". $PROFILE") and use: claude-mon, codex-mon, opencode-mon, kimi-mon'
