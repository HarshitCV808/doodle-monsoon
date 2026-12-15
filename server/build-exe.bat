@echo off
rem Doodle Monsoon: build DoodleMonsoon.exe on this Windows PC (the game + the OpenVINO AI in one file).
rem Run once from the unzipped folder; the exe lands in server\dist\DoodleMonsoon.exe. Needs Python 3.10+ and internet the first time.
cd /d "%~dp0"
if not exist .venv (
  py -3 -m venv .venv || python -m venv .venv
)
.venv\Scripts\python -m pip install -r requirements.txt pyinstaller || goto :fail
.venv\Scripts\pyinstaller --noconfirm --onefile --name DoodleMonsoon --add-data "..\dist;dist" --collect-all openvino --collect-submodules uvicorn app.py || goto :fail
echo.
echo Built: %~dp0dist\DoodleMonsoon.exe  (double-click it: it starts the AI and opens the game)
pause
exit /b 0
:fail
echo Build failed: see the messages above.
pause
exit /b 1
