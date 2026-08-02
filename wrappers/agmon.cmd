@echo off
rem Shim to use the agmon wrapper from cmd.exe:
rem   agmon claude -p "..."   /   agmon opencode run "..."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0agmon.ps1" %*
