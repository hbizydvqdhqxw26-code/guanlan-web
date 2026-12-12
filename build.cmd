@echo off
setlocal
cd /d "%~dp0src\frontend-react" || exit /b 1
if not exist node_modules\.bin\vite.cmd (
  call npm.cmd ci --ignore-scripts --no-audit --no-fund || exit /b 1
)
call npm.cmd run build || exit /b 1
cd ..
if not exist "..\output" mkdir "..\output"
set "target=guanlan-web"
if /i "%~1"=="preview" set "target=guanlan-web-next"
go build -trimpath -ldflags="-s -w" -o "..\output\%target%.exe" .
exit /b %errorlevel%
