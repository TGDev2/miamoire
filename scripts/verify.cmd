@echo off
setlocal
set "ROOT=%~dp0.."

if /i "%~1"=="full" goto full

call "%ROOT%\backend\vendor\bin\phpunit.bat" -c "%ROOT%\backend\phpunit.dist.xml" --exclude-filter Integration
if errorlevel 1 exit /b 1
goto mobile

:full
call "%ROOT%\backend\vendor\bin\phpunit.bat" -c "%ROOT%\backend\phpunit.dist.xml"
if errorlevel 1 exit /b 1

:mobile
pushd "%ROOT%\mobile"
call npm run typecheck
if errorlevel 1 goto failed
call npm test
if errorlevel 1 goto failed
popd
exit /b 0

:failed
popd
exit /b 1
