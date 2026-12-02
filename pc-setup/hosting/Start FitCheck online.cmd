@echo off
title FitCheck online (close this window to take the site offline)
cd /d "%~dp0.."
node hosting\host.cjs --public
pause
