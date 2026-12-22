@echo off
rem Starts Server Controller in this window and opens it in your browser. Close the window to quit.
cd /d "%~dp0"
start "" http://localhost:4777
node server.js
