@echo off
title SXHW-MIF Local API Server (Port 3000)
echo ===================================================
echo   SXHW-MIF Local API Server (http://127.0.0.1:3000)
echo   Keep this window open for WeChat DevTools!
echo ===================================================
cd /d "%~dp0server"
node src/server.js
pause
