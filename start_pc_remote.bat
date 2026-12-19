@echo off
setlocal
chcp 65001 >nul
title Wi-Fi Remote
cd /d "%~dp0"

rem ---------------------------------------------------------------------------------------------
rem  Wi-Fi Remote - PC side. Double-click this file. Nothing to install by hand:
rem   1. it uses Python if this PC has it (3.10 or newer); if not, it fetches the official portable
rem      Python once (~15 MB, from nuget.org, checked against a fixed SHA-256) into the "runtime" folder.
rem      Nothing is installed in Windows; deleting the folder removes it.
rem   2. the first time, it asks Windows once for permission to let phones through the firewall.
rem   3. it starts the server and shows a QR code to scan with the phone.
rem ---------------------------------------------------------------------------------------------

set "PY="
rem paths go to PowerShell through the environment: a folder name with an apostrophe cannot break the command
set "WR_DIR=%~dp0"
set "PY_URL=https://api.nuget.org/v3-flatcontainer/python/3.12.10/python.3.12.10.nupkg"
set "PY_SHA=0EB85C2DFCCCCF1B17352DE4C397F69194035B7D37149EACC16F1147D93DE3B8"

rem PY keeps its quotes: the folder path may contain spaces
if exist "%~dp0runtime\python\python.exe" set PY="%~dp0runtime\python\python.exe"
if not defined PY (
  py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1 && set "PY=py -3"
)
if not defined PY (
  python -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1 && set "PY=python"
)
if not defined PY call :get_python
if not defined PY goto :no_python

echo Stopping old Wi-Fi Remote servers...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'python%%' or Name like 'py.exe'\" | Where-Object { $_.CommandLine -like '*pc_server*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
timeout /t 1 /nobreak >nul

rem Firewall: phones on a hotspot or a "public" network are blocked until these rules exist.
netsh advfirewall firewall show rule name="WifiRemote TCP 47801" >nul 2>&1
if errorlevel 1 if not exist "%~dp0runtime\firewall-asked" (
  if not exist "%~dp0runtime" mkdir "%~dp0runtime"
  echo.> "%~dp0runtime\firewall-asked"
  echo Asking Windows once to let phones through the firewall ^(click Yes^)...
  powershell -NoProfile -Command "try { Start-Process -FilePath (Join-Path $env:WR_DIR 'allow_firewall.bat') -ArgumentList '/quiet' -Verb RunAs -Wait } catch { }" >nul 2>&1
)

echo Starting Wi-Fi Remote...
%PY% -u "%~dp0server\pc_server.py"
pause
exit /b


:get_python
echo.
echo Python was not found on this PC.
echo Getting the official portable Python 3.12 once (about 15 MB). Nothing is installed in Windows.
echo.
if not exist "%~dp0runtime" mkdir "%~dp0runtime"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue';" ^
  "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12;" ^
  "$zip = Join-Path $env:TEMP 'wifiremote-python.zip'; $tmp = Join-Path $env:TEMP 'wifiremote-python';" ^
  "Invoke-WebRequest -UseBasicParsing -Uri '%PY_URL%' -OutFile $zip;" ^
  "$h = (Get-FileHash -Algorithm SHA256 $zip).Hash; if ($h -ne '%PY_SHA%') { Remove-Item $zip; throw ('checksum mismatch: ' + $h) };" ^
  "if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }; Expand-Archive -Path $zip -DestinationPath $tmp -Force;" ^
  "$dest = Join-Path $env:WR_DIR 'runtime\python'; if (Test-Path $dest) { Remove-Item -Recurse -Force $dest };" ^
  "Move-Item (Join-Path $tmp 'tools') $dest; Remove-Item -Recurse -Force $tmp; Remove-Item $zip"
if exist "%~dp0runtime\python\python.exe" (
  set PY="%~dp0runtime\python\python.exe"
  echo Portable Python is ready.
)
exit /b


:no_python
echo.
echo ==================================================================
echo  Could not get Python automatically (no internet on this PC?).
echo  Install Python 3.10 or newer from python.org or the Microsoft
echo  Store (tick "Add python.exe to PATH"), then run this file again.
echo ==================================================================
pause
exit /b 1
