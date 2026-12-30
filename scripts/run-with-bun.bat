@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem Runs a script of the workspace with a Bun of the pinned version (WORKSPACE\bun-version) on Windows: one that a
rem host already has, else that release from GitHub, in a temporary folder removed at the end. The twin of
rem run-with-bun.sh; plan linux-macos, LMX8.3.
rem
rem   HostKitCore\scripts\run-with-bun.bat SCRIPT.ts [arguments]
rem
rem The entries are the workspace's thin .bat files. HK_DRY_RUN=1: with no Bun at hand the download is only named, and
rem the script does not run. Exit codes: the script's; 1 -- no Bun was got; 2 -- nothing could be started.

for %%I in ("%~dp0..\..") do set "WORKSPACE_DIR=%%~fI"
if "%~1"=="" (
    echo [run-with-bun] Usage: run-with-bun.bat ^<script.ts^> [arguments]
    exit /b 2
)
set "PINNED="
if exist "%WORKSPACE_DIR%\bun-version" set /p PINNED=<"%WORKSPACE_DIR%\bun-version"
if not defined PINNED (
    echo [run-with-bun] No pinned Bun version: %WORKSPACE_DIR%\bun-version is missing or empty.
    exit /b 2
)
set "PINNED=%PINNED: =%"

set "BUN="
for /d %%D in ("%WORKSPACE_DIR%\*") do if not defined BUN if exist "%%~fD\server\bun.exe" call :try "%%~fD\server\bun.exe"
if not defined BUN goto :download
"%BUN%" %*
exit /b %ERRORLEVEL%

rem The doubled quotes are for cmd /c: it strips the outer pair, and a path with a space keeps its own.
:try
for /f "usebackq delims=" %%V in (`""%~1" --version 2^>nul"`) do if "%%V"=="%PINNED%" set "BUN=%~1"
exit /b 0

:download
set "ASSET=bun-windows-x64"
set "URL=https://github.com/oven-sh/bun/releases/download/bun-v%PINNED%/%ASSET%.zip"
if "%HK_DRY_RUN%"=="1" (
    echo [run-with-bun] plan: no Bun %PINNED% in the workspace; download: %URL%
    echo [run-with-bun] plan: then run with it: %*
    exit /b 0
)
set "BUN_DIR=%TEMP%\hostkit-bun-%RANDOM%%RANDOM%"
mkdir "%BUN_DIR%"
if errorlevel 1 exit /b 1
echo [run-with-bun] No Bun %PINNED% in the workspace. Downloading %URL%
"%SystemRoot%\System32\curl.exe" --fail --location --show-error --silent --connect-timeout 30 --speed-limit 1 --speed-time 60 --output "%BUN_DIR%\bun.zip" "%URL%"
if errorlevel 1 goto :no_bun
"%SystemRoot%\System32\tar.exe" -xf "%BUN_DIR%\bun.zip" -C "%BUN_DIR%"
if errorlevel 1 goto :no_bun
"%BUN_DIR%\%ASSET%\bun.exe" %*
set "CODE=%ERRORLEVEL%"
rd /s /q "%BUN_DIR%" >nul 2>nul
exit /b %CODE%

:no_bun
echo [run-with-bun] Bun %PINNED% was not downloaded.
rd /s /q "%BUN_DIR%" >nul 2>nul
exit /b 1
