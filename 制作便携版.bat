@echo off
cd /d %~dp0
powershell -NoProfile -ExecutionPolicy Bypass -Command "if (-not (Test-Path node_modules)) { npm install }; npm run dist"
if errorlevel 1 pause
