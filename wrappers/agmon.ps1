<#
.SYNOPSIS
  Inicia um harness de código com captura de stdout/stderr para a pasta logs/
  do agmon, mantendo o output visível no console via Tee-Object.

.EXAMPLE
  .\agmon.ps1 claude -p "explique este repo"
  .\agmon.ps1 opencode run "fix the tests"

.NOTES
  O meta file grava o PID DESTE processo PowerShell (wrapperPid); o backend
  associa o log a qualquer processo harness que seja este PID ou descendente
  dele — por isso funciona mesmo quando o harness real é um node.exe filho.

  Limitação: com stdout redirecionado por pipe, harnesses detectam "não-TTY"
  e caem para modo plain/print. Ideal para execuções tipo `claude -p`; TUIs
  interativas completas podem renderizar de forma degradada.
#>
# Sem bloco param(): atributos [Parameter()] tornariam o script "advanced" e
# os parâmetros comuns capturariam flags do harness (ex.: `-p` casa com
# -PipelineVariable). Com $args puro, tudo passa adiante intacto.
if ($args.Count -lt 1) {
    Write-Error 'uso: agmon <harness> [args...]'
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
    Write-Error "agmon: comando '$Harness' não encontrado no PATH."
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
} | ConvertTo-Json -Compress
[System.IO.File]::WriteAllText($metaFile, $meta)

Write-Host "[agmon] $Harness iniciado com log em $logFile" -ForegroundColor DarkGray

# Em PS5.1, `2>&1` num exe nativo embrulha cada linha de stderr em ErrorRecord;
# com EAP=Stop isso mata o wrapper na primeira linha. Continue + "$_" achata
# tudo para texto puro antes do Tee.
$ErrorActionPreference = 'Continue'
try {
    if ($HarnessArgs) {
        & $Harness @HarnessArgs 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $logFile
    } else {
        & $Harness 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $logFile
    }
    exit $LASTEXITCODE
} finally {
    Add-Content -Path $logFile -Value "[agmon] processo encerrado em $((Get-Date).ToString('o'))"
}
