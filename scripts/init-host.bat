@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem Installation of a host of the workspace on Windows (Linux, macOS: init-host.sh).
rem
rem   init-host.bat HOST_SERVER_DIR      e.g.  init-host.bat C:\work\KKMindWave\Gnauralcity\server
rem
rem The work is in init-host.ts; the Bun to run it comes from run-with-bun.bat (plan linux-macos, LMX8.3).
rem HK_DRY_RUN=1 prints the plan and changes nothing. Exit codes: 0; 1 -- a step failed; 2 -- nothing could be started.

rem Checked before a Bun is downloaded.
if "%~1"=="" (
    echo [init-host] Usage: init-host.bat ^<host server dir^>
    exit /b 2
)
rem A path that ends with a backslash would take the closing quote with it.
for %%I in ("%~1\.") do set "HOST_SERVER_DIR=%%~fI"
if not exist "%HOST_SERVER_DIR%\package.json" (
    echo [init-host] Not a host server directory ^(no package.json^): %HOST_SERVER_DIR%
    exit /b 2
)
call "%~dp0run-with-bun.bat" "%~dp0init-host.ts" "%HOST_SERVER_DIR%"
exit /b %ERRORLEVEL%
