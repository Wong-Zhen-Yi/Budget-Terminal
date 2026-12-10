$ErrorActionPreference = 'Stop'
# Windows counterpart of install-linux-launcher.cjs: compiles a git-ignored Budget Terminal.exe into the
# daily checkout and adds Start Menu and desktop shortcuts to it. The daily checkout is this folder when
# it is clean main; otherwise it is a separate clone, and this folder's branch and files stay unchanged.
# The exe runs the launcher beside it. Re-run after moving a checkout that is itself the daily app.
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$appRoot = (& node (Join-Path $PSScriptRoot 'app-checkout.cjs')).Trim()
if ($LASTEXITCODE -ne 0 -or -not $appRoot) { throw 'Could not prepare the daily app checkout.' }
$source = Join-Path $PSScriptRoot 'windows-app.cs'
$icon = Join-Path $root 'apps\desktop\resources\budget-terminal-icon.ico'
$exe = Join-Path $appRoot 'Budget Terminal.exe'
# Use the C# compiler that ships with the .NET Framework running this PowerShell.
$compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw 'The .NET Framework C# compiler (csc.exe) was not found.' }

$staged = Join-Path ([IO.Path]::GetTempPath()) ('budget-terminal-' + [Guid]::NewGuid().ToString('N') + '.exe')
try {
  $output = & $compiler /nologo /target:winexe /optimize+ /reference:System.Windows.Forms.dll "/win32icon:$icon" "/out:$staged" $source
  if ($LASTEXITCODE -ne 0) { throw "Could not compile Budget Terminal.exe.`n$($output -join "`n")" }
  Copy-Item -LiteralPath $staged -Destination $exe -Force
} finally {
  if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Force }
}
Write-Host "Installed app: $exe"

# Names match the Linux entry. The app rewrites the Start Menu one with its notification identity.
# Remove the shortcuts installed under the previous name.
foreach ($folder in 'Programs', 'Desktop') {
  $old = Join-Path ([Environment]::GetFolderPath($folder)) 'Budget Terminal 2.0.lnk'
  if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force }
}
$shell = New-Object -ComObject WScript.Shell
$destinations = @(
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'Budget Terminal.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Budget Terminal.lnk')
)
foreach ($destination in $destinations) {
  $shortcut = $shell.CreateShortcut($destination)
  $shortcut.TargetPath = $exe
  $shortcut.WorkingDirectory = $appRoot
  $shortcut.IconLocation = "$exe,0"
  $shortcut.Description = 'Open Budget Terminal and update it from the published main branch'
  $shortcut.Save()
  Write-Host "Installed launcher: $destination"
}
# Like setup:linux, also install the btd terminal command.
& (Join-Path $PSScriptRoot 'install-bt.ps1')
Write-Host "Double-click Budget Terminal on the desktop or in the Start Menu. Each launch updates $appRoot when it is a clean main checkout, then builds and opens it."
