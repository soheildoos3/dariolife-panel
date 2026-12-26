@echo off
setlocal
chcp 65001 >nul
set "ROOT=%~dp0"

if not exist "%ROOT%backend\.env" (
  echo [ERROR] backend\.env not found.
  echo Copy backend\.env.example to backend\.env and set DATABASE_URL,
  echo JWT_SECRET_KEY, WARRANTY_ACTIVATION_SECRET and BOOTSTRAP_TOKEN.
  pause
  exit /b 1
)

set "BACKEND_PYTHON=python"
if exist "%ROOT%backend\.venv\Scripts\python.exe" set "BACKEND_PYTHON=%ROOT%backend\.venv\Scripts\python.exe"
if exist "%ROOT%backend\venv\Scripts\python.exe" set "BACKEND_PYTHON=%ROOT%backend\venv\Scripts\python.exe"

if not exist "%ROOT%dario-panel\node_modules" (
  echo [ERROR] dario-panel\node_modules not found. Run npm ci in dario-panel.
  pause
  exit /b 1
)

if not exist "%ROOT%dario-warranty\node_modules" (
  echo [ERROR] dario-warranty\node_modules not found. Run npm ci in dario-warranty.
  pause
  exit /b 1
)

start "Dario Backend - logs visible" cmd /k "cd /d ""%ROOT%backend"" && ""%BACKEND_PYTHON%"" -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"
start "Dario Panel - Vite" cmd /k "cd /d ""%ROOT%dario-panel"" && npm run dev -- --host 127.0.0.1 --port 5173 --strictPort"
start "Dario Warranty - Vite" cmd /k "cd /d ""%ROOT%dario-warranty"" && npm run dev -- --host 127.0.0.1 --port 5174 --strictPort"

echo.
echo Backend:  http://127.0.0.1:8000/api/health
echo Bootstrap: http://127.0.0.1:8000/api/auth/bootstrap-status
echo Panel:    http://127.0.0.1:5173
echo.
echo Backend errors will remain visible in the Backend window.
pause
