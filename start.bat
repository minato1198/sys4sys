@echo off
setlocal
cd /d "%~dp0"
title sys4sys

rem Usage: double-click this file or run "start.bat"
rem Pass --no-browser to skip opening http://127.0.0.1:3000 automatically.

where node >nul 2>&1
if errorlevel 1 (
  echo [sys4sys] Node.js was not found. Install Node.js 22 or later.
  pause
  exit /b 1
)

set "PNPM=pnpm"
where pnpm >nul 2>&1
if errorlevel 1 (
  where corepack >nul 2>&1
  if errorlevel 1 (
    echo [sys4sys] pnpm was not found. Install pnpm 12.14.0 or enable corepack.
    pause
    exit /b 1
  )
  set "PNPM=corepack pnpm"
)

if not exist ".env" (
  if exist ".env.example" (
    copy /y ".env.example" ".env" >nul
    echo [sys4sys] Created .env from .env.example.
    echo [sys4sys] Review SESSION_SECRET and ADMIN_PASSWORD in .env before production use.
  )
)

echo [sys4sys] Installing dependencies...
call %PNPM% install --frozen-lockfile
if errorlevel 1 (
  echo [sys4sys] Dependency installation failed.
  pause
  exit /b 1
)

if /i not "%~1"=="--no-browser" (
  start "" /b powershell -NoProfile -Command "for ($i = 0; $i -lt 90; $i++) { try { Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:3000/login' -TimeoutSec 1 | Out-Null; Start-Process 'http://127.0.0.1:3000'; exit } catch { Start-Sleep -Seconds 1 } }"
)

echo [sys4sys] Starting API (http://127.0.0.1:8787) and Web (http://127.0.0.1:3000)...
echo [sys4sys] Press Ctrl+C to stop.
call %PNPM% dev
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" pause
exit /b %EXIT_CODE%
