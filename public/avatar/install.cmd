@echo off
rem Trivia avatar - one time installer for Windows.
rem Installs into %LOCALAPPDATA%\TriviaAvatar, creates a "Trivia Avatar" icon on the desktop and starts it.
rem Later updates come from the trivia site automatically (only the files that changed).
setlocal
title Trivia Avatar - installing
set "APP=%LOCALAPPDATA%\TriviaAvatar"
set "BASE=https://trivia-efe0.onrender.com/avatar"
set "UV_PYTHON_INSTALL_DIR=%APP%\py"
set "UV_CACHE_DIR=%APP%\cache\uv"

echo.
echo  ==================================================
echo   Trivia Avatar - installing (one time)
echo   Folder: %APP%
echo   Download: about 1-1.5 GB in total. Keep this window open.
echo  ==================================================
echo.

if not exist "%APP%" mkdir "%APP%"
cd /d "%APP%" || goto fail

if not exist "%APP%\uv\uv.exe" (
  echo [1/4] Downloading the installer tool...
  curl -L --fail -o uv.zip https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip || goto fail
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Force 'uv.zip' 'uv'" || goto fail
  del uv.zip
)

echo [2/4] Downloading the launcher...
curl -L --fail -o launcher.py "%BASE%/launcher.py" || goto fail

echo [3/4] Installing Python 3.12 (private copy, does not touch other programs)...
"%APP%\uv\uv.exe" python install 3.12 || goto fail
if not exist "%APP%\core\Scripts\python.exe" (
  "%APP%\uv\uv.exe" venv --python 3.12 "%APP%\core" || goto fail
)

echo [4/4] Creating the desktop icon...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut(\"$d\Trivia Avatar.lnk\"); $s.TargetPath='%APP%\core\Scripts\python.exe'; $s.Arguments='\"%APP%\launcher.py\"'; $s.WorkingDirectory='%APP%'; $s.IconLocation='%SystemRoot%\System32\imageres.dll,18'; $s.Save()"

echo.
echo  Starting. The first start downloads the voice and face engines - it can take a while.
echo.
"%APP%\core\Scripts\python.exe" "%APP%\launcher.py"
goto end

:fail
echo.
echo  Installation failed. Check the internet connection and run this file again.
pause
:end
endlocal
