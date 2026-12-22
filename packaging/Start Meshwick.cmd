@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto :nonode
node "%~dp0start.mjs"
if errorlevel 1 pause
exit /b 0
:nonode
echo Meshwick needs Node.js 22 or newer.
echo Install it from https://nodejs.org/ and run this file again.
echo.
pause
exit /b 1
