@echo off
REM Vertice.bat - abre o Vertice a partir da copia portatil.
REM Na primeira vez neste computador, prepara o Python (tem de ser com ele parado).
setlocal
cd /d "%~dp0"
if not exist "%~dp0python\pythonw.exe" (
  echo Nao encontrei "%~dp0python\pythonw.exe".
  echo.
  echo Este arquivo so funciona dentro da copia portatil, por exemplo
  echo C:\vertice_portatil\Vertice.bat
  echo No seu computador normal, use o iniciar.bat.
  pause
  exit /b 1
)

if not exist "%~dp0python\.preparado" (
  echo Primeira vez neste computador: a preparar o Python, so desta vez...
  call "%~dp0python\Scripts\activate.bat"
  "%~dp0python\Scripts\conda-unpack.exe"
  if errorlevel 1 (
    echo.
    echo Falhou a preparacao do Python. Envie esta janela ao Claude.
    pause
    exit /b 1
  )
  echo ok> "%~dp0python\.preparado"
)

start "" "%~dp0python\pythonw.exe" "%~dp0app\janela.py"
