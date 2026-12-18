@echo off
cd /d "%~dp0"
node build.mjs || exit /b 1
powershell.exe -NoProfile -Command "Start-Process -FilePath 'node.exe' -ArgumentList 'quotes.mjs' -WindowStyle Hidden; Start-Process -FilePath (Resolve-Path -LiteralPath './Paper Trader.html').Path"
