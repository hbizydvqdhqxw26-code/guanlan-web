@echo off
setlocal
cd /d "%~dp0"
if not exist output\guanlan-market.exe call build.cmd
if not exist output\guanlan-market.exe exit /b 1
set "cfg=%~1"
if not defined cfg if exist local-config.path set /p "cfg="<local-config.path
output\guanlan-market.exe serve "%cfg%"
exit /b %errorlevel%
