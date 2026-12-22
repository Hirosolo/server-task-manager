@echo off
rem Starts Server Controller in the background (no window) and opens it in your browser.
rem To quit it later: end the "node.exe" whose command line is "server.js" in Task Manager.
cd /d "%~dp0"
powershell -NoProfile -Command "Start-Process -WindowStyle Hidden -FilePath node -ArgumentList 'server.js' -WorkingDirectory '%~dp0'"
timeout /t 2 /nobreak >nul
start "" http://localhost:4777
