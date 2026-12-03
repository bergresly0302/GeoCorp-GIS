@echo off
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Python 3 is required. Install Python with the Windows launcher, then try again.
  pause
  exit /b 1
)
py -3 sidecar\geocorp_profile_host.py --open %*
if errorlevel 1 echo GeoCorp could not start. Read the error above.
pause
