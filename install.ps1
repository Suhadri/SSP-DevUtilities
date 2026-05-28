param(
  [Parameter(ValueFromRemainingArguments=$true)]
  [string[]]$Args
)
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$installer = Join-Path $scriptDir "installer\install.py"
py $installer @Args
