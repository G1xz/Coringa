@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Instale o Node.js 22 ou superior em https://nodejs.org/ e abra este arquivo novamente.
  pause
  exit /b 1
)
if not exist "node_modules\onnxruntime-node" (
  call npm ci
  if errorlevel 1 goto falha
)
call npm run setup
if errorlevel 1 goto falha
echo.
echo Abra http://localhost:3000 no Chrome ou Edge quando aparecer "Coringa pronto".
echo Mantenha esta janela aberta durante o uso. Ctrl+C encerra o aplicativo.
echo.
call npm start
if errorlevel 1 goto falha
exit /b 0
:falha
echo.
echo Nao foi possivel iniciar. Confira a mensagem acima.
pause
exit /b 1
