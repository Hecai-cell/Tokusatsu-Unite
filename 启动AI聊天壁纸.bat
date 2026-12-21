@echo off
chcp 65001 >nul 2>&1
cd /d "%~dp0"

REM --- Resolve Node.js runtime（优先用系统 PATH 上的 node，便于在其他机器直接运行）---
set "NODE_DIR="
for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE_DIR set "NODE_DIR=%%~dpN"
REM fallback：本机开发者目录（其他用户可自行替换为你的 Node 安装目录）
if not defined NODE_DIR (
    for /d %%D in ("C:\Users\24819\.workbuddy\binaries\node\versions\*") do (
        if exist "%%D\node.exe" set "NODE_DIR=%%D"
    )
)
if not defined NODE_DIR set "NODE_DIR=D:\my-neuro\live-2d\node"
if not exist "%NODE_DIR%\node.exe" (
    echo [ERROR] 未找到 Node.js，请安装 Node 或检查 NODE_DIR 配置
    pause
    exit /b 1
)

set PATH=%NODE_DIR%;%~dp0node_modules\.bin;%PATH%
set ELECTRON_OVERRIDE_DIST_PATH=%~dp0node_modules\electron\dist
set ELECTRON_DISABLE_SECURITY_WARNINGS=true

echo [INFO] Starting AI Wallpaper Chat...

REM --- Kill stale instances of THIS app before launch ---
REM A zombie Electron process (left over after closing this console window) still
REM holds the single-instance lock and global shortcuts, which makes the newly
REM launched instance quit instantly and all keys appear dead.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*electron-wallpaper-ai*' } | Stop-Process -Force" >nul 2>&1

echo [INFO] node version:
"%NODE_DIR%\node.exe" -v
echo [INFO] electron version:
"%NODE_DIR%\node.exe" -e "console.log(require('./node_modules/electron/package.json').version)"
echo.

REM --- Launch Electron ---
"%NODE_DIR%\node.exe" "%~dp0node_modules\electron\cli.js" .

echo.
echo [INFO] Electron exited with code %errorlevel%
pause
