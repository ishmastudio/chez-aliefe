@echo off
chcp 65001 > nul
echo ============================================
echo   CHEZ ALIEFE - Build + Deploy Firebase
echo ============================================
echo.

cd /d "%~dp0"

echo [1/3] Installation firebase-tools...
call npm install -g firebase-tools
if errorlevel 1 (echo ERREUR: firebase-tools installation failed & pause & exit /b 1)

echo.
echo [2/3] Build React production...
call npm run build
if errorlevel 1 (echo ERREUR: npm run build failed & pause & exit /b 1)

echo.
echo [3/3] Deploy sur Firebase Hosting...
call firebase login
call firebase deploy --only hosting
if errorlevel 1 (echo ERREUR: firebase deploy failed & pause & exit /b 1)

echo.
echo ============================================
echo   SUCCES! App live sur:
echo   https://chez-aliefe.web.app
echo ============================================
pause
