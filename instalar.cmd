@echo off
setlocal
cd /d "%~dp0"
title Cursor - instalacao
where node >nul 2>nul || goto semnode

rem IA local gratuita: instala o Ollama se ainda nao existir. O agente baixa o modelo sozinho depois.
where ollama >nul 2>nul && goto temollama
if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" goto temollama
echo Instalando o Ollama, a IA local gratuita do Cursor...
winget install --id Ollama.Ollama -e --silent --accept-source-agreements --accept-package-agreements
if errorlevel 1 echo Nao foi possivel instalar o Ollama agora. O Cursor funciona com o classificador por regras ate la.
:temollama

echo Instalando dependencias...
call npm.cmd install || goto erro
echo Gerando a interface...
call npm.cmd run build || goto erro

rem Inicia com o Windows por padrao. Responda N em 10 segundos para nao ativar.
choice /c SN /t 10 /d S /m "Iniciar o Cursor automaticamente com o Windows"
if errorlevel 2 goto iniciar
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-autostart.ps1"
:iniciar
echo.
echo Pronto. A Cursor Intelligence se configura sozinha: inicia o Ollama, baixa o modelo e organiza suas Skills.
call "%~dp0iniciar.cmd"
exit /b 0

:semnode
echo Node.js nao encontrado. Instale a versao 22 ou mais recente em https://nodejs.org e rode este arquivo de novo.
pause
exit /b 1
:erro
echo A instalacao falhou. Veja as mensagens acima.
pause
exit /b 1
