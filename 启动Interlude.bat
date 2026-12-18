@echo off
cd /d "%~dp0"
if not exist "node_modules\electron\install.js" (
  echo [Interlude] Run npm ci before using this launcher.
  exit /b 1
)
if not exist "dist\index.html" (
  echo [Interlude] First run - building UI...
  call npm run build || exit /b 1
)
node node_modules\electron\install.js || exit /b 1
start "" ".\node_modules\electron\dist\electron.exe" .
