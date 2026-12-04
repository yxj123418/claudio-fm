@echo off
setlocal
set "CLAUDIO_EXE=%LOCALAPPDATA%\Programs\Claudio\Claudio.exe"
if exist "%~dp0..\Claudio.exe" set "CLAUDIO_EXE=%~dp0..\Claudio.exe"
if exist "%~dp0Claudio.exe" set "CLAUDIO_EXE=%~dp0Claudio.exe"
if not exist "%CLAUDIO_EXE%" (
  echo Claudio was not found. Place this folder's files next to the installed Claudio.exe and retry.
  pause
  exit /b 1
)
echo Claudio diagnostics. No Node.js installation is required.
echo Keys, cookies and chat history are NOT included in the report.
echo Music tests use a public song without your music account.
echo.
echo OPTIONAL: the AI test runs two short AI turns (up to FOUR HTTP attempts) using your saved AI settings.
echo It may incur API charges. It does not change music, chat or user data.
set "CLAUDIO_DIAGNOSTIC_AI=0"
set "AI_CONSENT="
set /p "AI_CONSENT=Run the optional AI tool test? [y/N]: "
if /i "%AI_CONSENT%"=="y" set "CLAUDIO_DIAGNOSTIC_AI=1"
set "CLAUDIO_DIAGNOSTIC_REPORT=%~dp0Claudio-diagnostic-%RANDOM%-%RANDOM%.json"
set "ELECTRON_RUN_AS_NODE=1"
set "NODE_OPTIONS="
echo Running checks. Please wait; leave your normal Claudio app open.
start "" /wait "%CLAUDIO_EXE%" "%~dp0claudio-user-diagnostic.cjs"
if not exist "%CLAUDIO_DIAGNOSTIC_REPORT%" (
  echo No report was created. Do not disable Windows security. Report this failure to the developer.
  pause
  exit /b 1
)
echo.
echo Send this diagnostic report to the developer:
echo "%CLAUDIO_DIAGNOSTIC_REPORT%"
echo This reports observations, not a guarantee that every application feature works.
pause
endlocal


