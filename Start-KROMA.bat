@echo off
rem KROMA // LABS: double-click to start. Closing this window stops the server.
title KROMA // LABS
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20+ is required: https://nodejs.org & pause & exit /b 1)
node scripts\launch.mjs %*
if errorlevel 1 pause
