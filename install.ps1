param(
  [Parameter(ValueFromRemainingArguments=$true)]
  [string[]]$RemainingArgs
)
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$installer = Join-Path $scriptDir "installer\install.py"
$pyLauncher = Get-Command py -ErrorAction SilentlyContinue
if ($pyLauncher) {
  & $pyLauncher.Source -3 $installer @RemainingArgs
  exit $LASTEXITCODE
}

$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) {
  Write-Error "Python 3 was not found. Install Python 3.10+ and rerun this installer."
  exit 1
}

& $python.Source $installer @RemainingArgs
exit $LASTEXITCODE
