@echo off
title Okey Game Launcher

echo ================================
echo Okey Game baslatiliyor...
echo ================================
echo.

set ADMIN_SECRET=313531357894561230000!

echo Server baslatiliyor...
start "Okey Server" cmd /k "cd /d "%~dp0server" && set ADMIN_SECRET=%ADMIN_SECRET% && node index.js"

timeout /t 2 /nobreak >nul

echo Client baslatiliyor...
start "Okey Client" cmd /k "cd /d "%~dp0client" && npm run dev"

echo.
echo Server ve client ayri pencerelerde baslatildi.
echo Bu pencereyi kapatabilirsin.
pause