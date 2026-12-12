@echo off
setlocal
cd /d "%~dp0src"
if not exist "..\output" mkdir "..\output"
go build -buildvcs=false -trimpath -ldflags="-s -w" -o "..\output\guanlan-web.exe" .
exit /b %errorlevel%
