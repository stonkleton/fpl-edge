@echo off
cd /d "%~dp0"
echo ==========================================
echo   FPL Edge - refreshing data
echo ==========================================
python refresh.py --no-pause
if errorlevel 1 (
  echo.
  echo Something went wrong. See the messages above.
  pause
  exit /b 1
)
echo.
echo Opening the dashboard...
start "" "%~dp0index.html"
