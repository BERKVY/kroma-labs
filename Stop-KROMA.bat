@echo off
rem Stops the background server started by Start-KROMA.vbs / the desktop shortcut.
cd /d "%~dp0"
node scripts\launch.mjs --stop
ping -n 3 127.0.0.1 >nul
