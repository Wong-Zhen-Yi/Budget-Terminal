# One-enter Windows install: download the packaged setup exe and open it.
# Usage (PowerShell):
#   irm https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-windows-setup.ps1 | iex
# Or from a checkout:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-windows-setup.ps1
$ErrorActionPreference = 'Stop'

$url = if ($env:BUDGET_TERMINAL_SETUP_URL) {
  $env:BUDGET_TERMINAL_SETUP_URL
} else {
  'https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe'
}

$installDir = if ($env:BUDGET_TERMINAL_SETUP_DIR) {
  $env:BUDGET_TERMINAL_SETUP_DIR
} else {
  Join-Path $env:LOCALAPPDATA 'BudgetTerminal'
}

$dest = Join-Path $installDir 'Budget-Terminal-Setup.exe'
$reinstall = $args -contains '-Reinstall'

New-Item -ItemType Directory -Force -Path $installDir | Out-Null

if ($reinstall -or -not (Test-Path -LiteralPath $dest -PathType Leaf)) {
  Write-Host "Downloading Budget Terminal setup to $dest ..."
  $tmp = Join-Path $installDir ('Budget-Terminal-Setup.' + [Guid]::NewGuid().ToString('N') + '.exe')
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $tmp
    Move-Item -LiteralPath $tmp -Destination $dest -Force
  } finally {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  }
}

Write-Host 'Starting the Budget Terminal installer ...'
Write-Host 'If Windows SmartScreen appears, choose More info, then Run anyway.'
Start-Process -FilePath $dest
