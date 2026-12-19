@echo off
rem Apaga da pasta app os ficheiros que o programa ja nao usa (editores antigos e zips de atualizacoes).
cd /d "%~dp0"
for %%f in (editor_superficie.html editor_regras.html files.zip files2.zip files3.zip) do if exist "%%f" del "%%f" && echo Apagado: %%f
echo Pronto.
pause
(goto) 2>nul & del "%~f0"
