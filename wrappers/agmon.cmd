@echo off
rem Shim para usar o wrapper do agmon a partir do cmd.exe:
rem   agmon claude -p "..."   /   agmon opencode run "..."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0agmon.ps1" %*
