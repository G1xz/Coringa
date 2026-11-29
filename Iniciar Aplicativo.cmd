@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Instale o Node.js 22 ou superior em https://nodejs.org/ e tente novamente.
  pause
  exit /b 1
)
if not exist "node_modules\electron\dist\electron.exe" (
  call npm ci
  if errorlevel 1 goto falha
)
call npm run setup
if errorlevel 1 goto falha
call npm run desktop
if errorlevel 1 goto falha
exit /b 0
:falha
echo Nao foi possivel iniciar. Confira a mensagem acima.
pause
exit /b 1
