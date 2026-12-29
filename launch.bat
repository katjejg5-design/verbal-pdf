@echo off
title VerbalPDF Local Server
echo Starting VerbalPDF ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -OpenBrowser
if errorlevel 1 pause
