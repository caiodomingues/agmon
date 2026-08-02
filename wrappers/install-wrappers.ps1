<#
.SYNOPSIS
  Adiciona funções `agmon`, `claude-mon`, `codex-mon`, `opencode-mon` e
  `kimi-mon` ao seu $PROFILE do PowerShell (opt-in, idempotente).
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
    Write-Host "agmon: wrappers atualizados em $PROFILE"
} else {
    Add-Content -Path $PROFILE -Value "`n$block" -Encoding UTF8
    Write-Host "agmon: wrappers instalados em $PROFILE"
}
Write-Host 'Abra um novo terminal (ou rode ". $PROFILE") e use: claude-mon, codex-mon, opencode-mon, kimi-mon'
