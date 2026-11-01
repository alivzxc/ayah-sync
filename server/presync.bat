@echo off
REM Pre-sync YouTube videos into the Ayah Sync library (see presync.py).
cd /d "%~dp0"
if "%~1"=="" (
  set /p LINKS=Paste YouTube links or a playlist link, then press Enter: 
) else (
  set LINKS=%*
)
.venv\Scripts\python.exe presync.py %LINKS%
pause
