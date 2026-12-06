@echo off
setlocal
set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '%APP_DIR%\node_modules\electron\dist\electron.exe' -ArgumentList '.' -WorkingDirectory '%APP_DIR%' -Verb RunAs"
