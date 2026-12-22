@echo off
setlocal
pushd "%~dp0"
if errorlevel 1 exit /b 1
set "TEMP=%CD%\.runtime\tmp"
set "TMP=%TEMP%"
set "BUN_INSTALL_CACHE_DIR=%TEMP%\bun"
set "BUN_TMPDIR=%TEMP%"
set "BUN_RUNTIME_TRANSPILER_CACHE_PATH=%TEMP%\transpiler"
set "NODE_COMPILE_CACHE=%TEMP%\node"
set "npm_config_cache=%TEMP%\npm"
set "XDG_CACHE_HOME=%TEMP%"
if not exist "%TEMP%" mkdir "%TEMP%"
where.exe node >nul 2>nul
if errorlevel 1 (
  echo Node.js 24.13 or newer is required.
  goto error
)
where.exe bun >nul 2>nul
if errorlevel 1 (
  echo Bun 1.3.12 is required. See README.md.
  goto error
)
call bun install --frozen-lockfile
if errorlevel 1 goto error
call bun run check
if errorlevel 1 goto error
call bun run build
if errorlevel 1 goto error
node scripts/local.mjs
if errorlevel 1 goto error
popd
exit /b 0
:error
popd
pause
exit /b 1
