@echo off
REM iniciar.bat - abre o programa de nuvens de pontos
setlocal
set "CONDA_BASE="
for %%D in ("%USERPROFILE%\miniforge3" "%LOCALAPPDATA%\miniforge3" "C:\ProgramData\miniforge3" "C:\miniforge3") do (
  if exist "%%~D\Scripts\activate.bat" if not defined CONDA_BASE set "CONDA_BASE=%%~D"
)
if not defined CONDA_BASE (
  echo Nao encontrei o Miniforge nas pastas habituais.
  echo Abra o Miniforge Prompt, rode:  where conda
  echo e envie o resultado.
  pause
  exit /b 1
)
echo Miniforge encontrado em: %CONDA_BASE%
call "%CONDA_BASE%\Scripts\activate.bat" "%CONDA_BASE%"
call conda activate nuvem
if errorlevel 1 (
  echo Nao consegui ativar o ambiente "nuvem".
  pause
  exit /b 1
)
python "%~dp0servidor.py"
if errorlevel 1 pause
