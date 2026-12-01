@echo off
cd /d "%~dp0"
title Cursor Agent
start "" http://127.0.0.1:4317
call npm.cmd start
