<#
.SYNOPSIS
  Adds `agmon`, `claude-mon`, `codex-mon`, `opencode-mon` and `kimi-mon`
  functions to your PowerShell $PROFILE (opt-in, idempotent).
#>
$marker = '# >>> agmon wrappers >>>'
$endMarker = '# <<< agmon wrappers <<<'
$wrapperPath = Join-Path $PSScriptRoot 'agmon.ps1'
# Single quotes are doubled so an apostrophe in the install path cannot end the
# string literal and break parsing of the whole profile.
$quotedPath = $wrapperPath -replace "'", "''"

$block = @"
$marker
function agmon { & '$quotedPath' @args }
function claude-mon { & '$quotedPath' claude @args }
function codex-mon { & '$quotedPath' codex @args }
function opencode-mon { & '$quotedPath' opencode @args }
function kimi-mon { & '$quotedPath' kimi @args }
$endMarker
"@

# Windows PowerShell defaults would decode a BOM-less profile as ANSI and write
# it back as UTF-8, mangling every non-ASCII character the user already had.
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Save-Profile {
    param([string]$Path, [string]$Text, [System.Text.Encoding]$Encoding)
    $temp = "$Path.agmon.tmp"
    [System.IO.File]::WriteAllText($temp, $Text, $Encoding)
    Move-Item -LiteralPath $temp -Destination $Path -Force
}

if (-not (Test-Path -LiteralPath $PROFILE)) {
    New-Item -ItemType File -Path $PROFILE -Force | Out-Null
}

$content = [System.IO.File]::ReadAllText($PROFILE, $utf8NoBom)
$pattern = [regex]::Escape($marker) + '[\s\S]*?' + [regex]::Escape($endMarker)
$existing = [regex]::Match($content, $pattern)

if (-not $existing.Success -and ($content.Contains($marker) -or $content.Contains($endMarker))) {
    Write-Warning "agmon: $PROFILE has an agmon marker without its matching pair, so the wrapper block cannot be located safely."
    Write-Warning "agmon: remove the stray '$marker' / '$endMarker' line (and any leftover wrapper functions) from the profile, then run this script again."
    exit 1
}

# Written once: a later run would otherwise overwrite the pre-agmon profile
# with one that already contains the wrapper block.
if (-not (Test-Path -LiteralPath "$PROFILE.agmon.bak")) {
    Copy-Item -LiteralPath $PROFILE -Destination "$PROFILE.agmon.bak"
}

if ($existing.Success) {
    $updated = [regex]::Replace($content, $pattern, $block.TrimEnd())
    Save-Profile -Path $PROFILE -Text $updated -Encoding $utf8NoBom
    Write-Host "agmon: wrappers updated in $PROFILE (backup: $PROFILE.agmon.bak)"
} else {
    $separator = ''
    if ($content.Length -gt 0) {
        $separator = if ($content.EndsWith("`n")) { "`r`n" } else { "`r`n`r`n" }
    }
    Save-Profile -Path $PROFILE -Text ($content + $separator + $block.TrimEnd() + "`r`n") -Encoding $utf8NoBom
    Write-Host "agmon: wrappers installed in $PROFILE (backup: $PROFILE.agmon.bak)"
}
Write-Host 'Open a new terminal (or run ". $PROFILE") and use: claude-mon, codex-mon, opencode-mon, kimi-mon'
