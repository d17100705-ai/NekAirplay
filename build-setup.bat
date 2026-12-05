@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Nek Airplay - build installer

echo ============================================
echo   Nek Airplay: build the Windows installer
echo ============================================
echo.

rem ---- 1. Node.js ----
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed or not on PATH. Install it from https://nodejs.org and run this again.
  goto :fail
)

rem ---- 2. Ask for the version (the in-app updater only offers a build whose version is higher) ----
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "VERSION=%%v"
echo Current version in package.json: %VERSION%
echo.
:askversion
set "NEWVER="
set /p "NEWVER=Enter the version to build, like 1.0.0: "
if not defined NEWVER goto :askversion
echo %NEWVER%| findstr /r /x "[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*" >nul
if errorlevel 1 (
  echo Invalid version. Use three numbers separated by dots, for example 1.0.0
  goto :askversion
)
call npm version "%NEWVER%" --no-git-tag-version --allow-same-version >nul
if errorlevel 1 goto :fail
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "VERSION=%%v"
if not "%VERSION%"=="%NEWVER%" (
  echo ERROR: could not set the version to %NEWVER%.
  goto :fail
)
echo Building version %VERSION%
echo.

rem ---- 3. Dependencies ----
set "NEEDINSTALL="
if not exist "node_modules\electron-builder" set "NEEDINSTALL=1"
if not exist "node_modules\rcedit" set "NEEDINSTALL=1"
if defined NEEDINSTALL (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 goto :fail
)

rem ---- 4. Bundled UxPlay folder (copied from MSYS2 if it is missing) ----
if not exist "uxplay\uxplay.exe" (
  if exist "C:\msys64\msys2_shell.cmd" (
    echo uxplay folder missing. Collecting it from MSYS2...
    call "C:\msys64\msys2_shell.cmd" -defterm -here -no-start -ucrt64 -c "bash scripts/prepare-uxplay.sh"
  )
)
if not exist "uxplay\uxplay.exe" (
  echo.
  echo ERROR: uxplay\uxplay.exe not found.
  echo Open the MSYS2 UCRT64 terminal in this folder and run:  bash scripts/prepare-uxplay.sh
  echo Then run this file again.
  goto :fail
)

rem ---- Optional: bundle scrcpy so Android mirroring works out of the box ----
if not exist "scrcpy" mkdir "scrcpy"
if not exist "scrcpy\scrcpy.exe" (
  echo NOTE: scrcpy\scrcpy.exe not found, so the installer will not include Android support.
  echo To include it, unzip scrcpy for Windows ^(github.com/Genymobile/scrcpy/releases^) into the scrcpy folder here.
  echo.
)

rem ---- 5. Build ----
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
echo Building the installer, this can take a few minutes...
call npm run dist -- --publish never
if errorlevel 1 goto :fail

set "OUT=dist\NekAirplay-Setup-%VERSION%.exe"
if not exist "%OUT%" (
  echo ERROR: build finished but %OUT% was not found. Check the dist folder.
  goto :fail
)

rem ---- Delete installers of other versions (only after this build succeeded) ----
for %%f in ("dist\NekAirplay-Setup-*.exe" "dist\NekAirplay-Setup-*.exe.blockmap") do (
  if /i not "%%~nxf"=="NekAirplay-Setup-%VERSION%.exe" if /i not "%%~nxf"=="NekAirplay-Setup-%VERSION%.exe.blockmap" (
    echo Deleting old file: %%~nxf
    del /q "%%~f"
  )
)

echo.
echo ============================================
echo   Done: %OUT%
echo ============================================
echo.
echo To publish an update that existing users get automatically:
echo   1. On GitHub create a new release with the tag  v%VERSION%
echo   2. Upload  NekAirplay-Setup-%VERSION%.exe  to it
echo Installed apps will then show the green "Update to %VERSION%" button.
echo.
explorer /select,"%CD%\%OUT%"
pause
exit /b 0

:fail
echo.
echo Build failed.
pause
exit /b 1
