@echo off
chcp 65001 > nul
cd /d "%~dp0"
echo === Git Push - CHEZ ALIEFE ===
echo.
git init -b main
git config user.email "willystar225@gmail.com"
git config user.name "WILLY"
git add .
git commit -m "Initial commit - CHEZ ALIEFE app"
git remote remove origin 2>nul
git remote add origin https://github.com/ishmastudio/chez-aliefe.git
echo.
echo Push en cours vers github.com/ishmastudio/chez-aliefe...
git push -u origin main
echo.
pause
