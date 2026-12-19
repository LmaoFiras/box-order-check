@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 24 LTS, then double-click this again.
  pause
  exit /b 1
)
node scripts\start-pilot.mjs
if errorlevel 1 pause
