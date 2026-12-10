@echo off
rem Doodle Monsoon: start the local OpenVINO AI server (Windows). First run installs into .venv.
cd /d "%~dp0"
if not exist .venv (
  py -3 -m venv .venv || python -m venv .venv
  .venv\Scripts\python -m pip install -r requirements.txt
)
.venv\Scripts\python app.py %*
pause
