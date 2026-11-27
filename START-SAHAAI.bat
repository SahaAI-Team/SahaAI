@echo off
rem Double-click to start SahaAI: servers + Android app (rebuilds the app if the Wi-Fi IP changed).
rem   START-SAHAAI.bat -Rebuild      rebuild the app after code changes
rem   START-SAHAAI.bat -Web          also start the web version
rem   START-SAHAAI.bat -Emulator     emulator only, works without Wi-Fi (still needs internet for the database + AI)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-android.ps1" %*
pause
