@echo off
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo [Anime Box] First run: building UI...
  call npm run build
)
start "" ".\node_modules\electron\dist\electron.exe" .
