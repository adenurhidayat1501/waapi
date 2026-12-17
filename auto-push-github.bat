@echo off
setlocal
title OpenWA - Auto Push GitHub

:: Menjalankan auto-push-github.ps1 dengan ExecutionPolicy Bypass
:: sehingga aman dijalankan meski PowerShell script policy di Windows dibatasi.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0auto-push-github.ps1" %*
set EXIT_CODE=%ERRORLEVEL%

:: Jika dijalankan dengan double-click dari Windows Explorer, tahan jendela agar hasil URL bisa di-copy
echo %CMDCMDLINE% | find /i "%~0" >nul
if not errorlevel 1 (
    echo.
    pause
)

exit /b %EXIT_CODE%
