@echo off
chcp 65001 >nul
set PYTHONUTF8=1
title Tokusatsu Unite - AI Services
cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel%==0 (
    python "%~dp0download-ai-services.py" %*
) else (
    echo.
    echo  [ERROR] Python not found.
    echo  Please install Python 3.8 or newer: https://www.python.org/downloads/
    echo  Remember to check "Add Python to PATH" during installation.
    echo.
)

echo.
pause
