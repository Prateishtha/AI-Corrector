@echo off
setlocal
cd /d "%~dp0"
if exist "%~dp0.venv\Scripts\python.exe" (
  start "" http://127.0.0.1:8765
  "%~dp0.venv\Scripts\python.exe" codeguard.py
) else (
  where py >nul 2>nul
  if %errorlevel%==0 (
    start "" http://127.0.0.1:8765
    py -3 codeguard.py
  ) else (
    start "" http://127.0.0.1:8765
    python codeguard.py
  )
)
if errorlevel 1 (
  echo CodeGuard could not start. Install Python 3.10 or later and run this file again.
  pause
)
endlocal
