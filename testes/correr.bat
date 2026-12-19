@echo off
REM correr.bat - corre os testes do Vertice no ambiente "nuvem" (ver testes\LEIAME.md)
setlocal
set "CONDA_BASE="
for %%D in ("%USERPROFILE%\miniforge3" "%LOCALAPPDATA%\miniforge3" "C:\ProgramData\miniforge3" "C:\miniforge3") do (
  if exist "%%~D\Scripts\activate.bat" if not defined CONDA_BASE set "CONDA_BASE=%%~D"
)
if not defined CONDA_BASE ( echo Nao encontrei o Miniforge. & pause & exit /b 1 )
call "%CONDA_BASE%\Scripts\activate.bat" "%CONDA_BASE%"
call conda activate nuvem
python "%~dp0correr.py" %*
pause
