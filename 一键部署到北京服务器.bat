@echo off
title Deploy SXHW-MIF to Beijing ECS (8.152.213.123)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\deploy_ecs.ps1"
echo.
pause
