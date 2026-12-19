@echo off
rem Lets phones reach Wi-Fi Remote through Windows Firewall on every network type:
rem home Wi-Fi, "public" networks, the phone's hotspot and this PC's own Mobile hotspot.
rem It asks for administrator permission by itself. Run it again any time; it replaces its old rules.

rem fltmc only works with administrator rights (unlike "net session", it does not need the Server service)
fltmc >nul 2>&1
if errorlevel 1 (
  if /i "%~1"=="/elevated" (
    echo Windows did not give administrator rights, so the rules were not added.
    pause
    exit /b 1
  )
  echo Asking Windows for permission...
  rem the path goes through the environment: an apostrophe in a folder name cannot break the command
  set "WR_SELF=%~f0"
  set "WR_ARGS=/elevated %~1"
  powershell -NoProfile -Command "Start-Process -FilePath $env:WR_SELF -ArgumentList $env:WR_ARGS -Verb RunAs"
  exit /b
)

echo Adding Windows Firewall rules for Wi-Fi Remote...
netsh advfirewall firewall delete rule name="WifiRemote TCP 47801" >nul 2>&1
netsh advfirewall firewall delete rule name="WifiRemote UDP 47800" >nul 2>&1
netsh advfirewall firewall delete rule name="WifiRemote TLS 47803" >nul 2>&1
netsh advfirewall firewall add rule name="WifiRemote TCP 47801" dir=in action=allow protocol=TCP localport=47801 profile=any >nul
netsh advfirewall firewall add rule name="WifiRemote UDP 47800" dir=in action=allow protocol=UDP localport=47800 profile=any >nul
netsh advfirewall firewall add rule name="WifiRemote TLS 47803" dir=in action=allow protocol=TCP localport=47803 profile=any >nul
echo.
echo Done: phones can now reach this PC on Wi-Fi, hotspots and cable.
if /i not "%~1"=="/quiet" if /i not "%~2"=="/quiet" pause
