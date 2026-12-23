@echo off
REM montar_portatil.bat - cria a copia portatil do Vertice, que corre noutro
REM computador Windows sem instalar nada (nem Python, nem Miniforge).
REM Corra-o a partir do Miniforge Prompt:  C:\vertice\app\montar_portatil.bat
setlocal

for %%I in ("%~dp0..") do set "ORIGEM=%%~fI"
set "DESTINO=%ORIGEM%_portatil"
echo.
echo  Origem:  %ORIGEM%
echo  Destino: %DESTINO%
echo.

if exist "%DESTINO%" (
  echo A pasta de destino ja existe. Apague-a ou mude-lhe o nome e corra de novo.
  pause
  exit /b 1
)
where conda >nul 2>nul
if errorlevel 1 (
  echo Corra este arquivo a partir do Miniforge Prompt.
  pause
  exit /b 1
)

echo [1/5] A preparar o conda-pack e a janela propria (so na primeira vez demora)...
call conda install -y -n nuvem -c conda-forge conda-pack >nul
call conda activate nuvem
if errorlevel 1 (
  echo Nao consegui ativar o ambiente "nuvem".
  pause
  exit /b 1
)
python -m pip install --quiet pywebview pypdfium2
if errorlevel 1 (
  echo Falhou a instalacao do pywebview ou do pypdfium2. Envie as mensagens acima ao Claude.
  pause
  exit /b 1
)

echo [2/5] A empacotar o Python com o PDAL (alguns minutos)...
call conda-pack -n nuvem -o "%TEMP%\nuvem_python.zip" --force --ignore-missing-files
if errorlevel 1 (
  echo Falhou o empacotamento do Python. Envie as mensagens acima ao Claude.
  pause
  exit /b 1
)

echo [3/5] A extrair o Python portatil...
mkdir "%DESTINO%\python"
tar -xf "%TEMP%\nuvem_python.zip" -C "%DESTINO%\python"
if errorlevel 1 (
  echo Falhou a extracao do Python.
  pause
  exit /b 1
)
del "%TEMP%\nuvem_python.zip"

REM Ferramentas e listas do GNSS: descarrega so o que faltar, para o portatil e o instalador as levarem
python "%ORIGEM%\app\gnss_preparar.py" --falta
if errorlevel 1 echo AVISO: faltam ferramentas do GNSS; o Vertice descarrega-as ao abrir o separador GNSS.

echo [4/5] A copiar o programa e o Potree...
robocopy "%ORIGEM%\app" "%DESTINO%\app" /E /XD __pycache__ .git /XF recentes.json voos_recentes.json config.json fila.json *.tmp *.zip editor_superficie.html editor_regras.html consultop.iss consultop.ico consultop.png "Consultop PointCloud.bat" migrar_para_vertice.bat /NFL /NDL /NJH /NJS /NP >nul
robocopy "%ORIGEM%\potree\build" "%DESTINO%\potree\build" /E /NFL /NDL /NJH /NJS /NP >nul
robocopy "%ORIGEM%\potree\libs" "%DESTINO%\potree\libs" /E /NFL /NDL /NJH /NJS /NP >nul
copy /Y "%ORIGEM%\LICENSE" "%DESTINO%\LICENSE" >nul
copy /Y "%ORIGEM%\LEIAME.md" "%DESTINO%\LEIAME.md" >nul
mkdir "%DESTINO%\dados" "%DESTINO%\projetos" "%DESTINO%\saidas" 2>nul
copy /y "%~dp0Vertice.bat" "%DESTINO%\" >nul
REM Instalador do ODM (opcional): C:\vertice\extras\ODM_Setup*.exe -> extras\ODM_Setup.exe (o vertice.iss usa-o)
for %%F in ("%ORIGEM%\extras\ODM_Setup*.exe") do (
  mkdir "%DESTINO%\extras" 2>nul
  copy /y "%%~fF" "%DESTINO%\extras\ODM_Setup.exe" >nul
  echo       Instalador do ODM incluido: %%~nxF
)

echo.
choice /c SN /m "[5/5] Copiar tambem os dados (nuvens, projetos, correcoes e resultados)"
if errorlevel 2 goto fim
robocopy "%ORIGEM%\dados" "%DESTINO%\dados" /E /XF *.a_processar.copc.laz /NFL /NDL /NJH /NJS /NP >nul
robocopy "%ORIGEM%\projetos" "%DESTINO%\projetos" /E /XF *.tmp /NFL /NDL /NJH /NJS /NP >nul
robocopy "%ORIGEM%\saidas" "%DESTINO%\saidas" /E /NFL /NDL /NJH /NJS /NP >nul

:fim
echo.
echo Pronto! A copia portatil esta em:
echo   %DESTINO%
echo Para usar noutro computador, copie a pasta inteira (ou um zip dela) e
echo de dois cliques em "Vertice.bat".
echo Para gerar o instalador, abra o vertice.iss no Inno Setup e compile.
echo.
pause
