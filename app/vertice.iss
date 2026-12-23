; vertice.iss - instalador do Vértice (Inno Setup 6)
; 1) Monte primeiro a copia portatil com o montar_portatil.bat (pasta C:\vertice_portatil).
; 2) Abra este arquivo no Inno Setup e carregue em Build > Compile (ou Ctrl+F9).
; 3) O instalador fica em C:\vertice_instalador.
;
; Mudanca de nome (o programa chamava-se Consultop PointCloud):
;   instala em Programs\Vertice. Se encontrar a instalacao antiga (Programs\Consultop PointCloud),
;   muda para a pasta nova os dados do utilizador (projetos, dados, saidas, extras e as definicoes
;   deste computador) e so depois apaga a pasta antiga. Os atalhos antigos sao tirados.
;   Se algum item nao puder ser mudado, a pasta antiga fica e o instalador diz o que ficou la.
;
; OpenDroneMap (separador Fotogrametria), opcional:
;   Descarregue o instalador do ODM para Windows (ODM_Setup_x.y.z.exe, em
;   github.com/OpenDroneMap/ODM/releases) e ponha-o em C:\vertice\extras\ antes do passo 1.
;   O montar_portatil.bat copia-o para C:\vertice_portatil\extras\ODM_Setup.exe e este instalador
;   passa a oferecer "Instalar o OpenDroneMap". Sem esse ficheiro, compila como antes, sem o ODM.

#define Nome "Vértice"
#define Versao "0.8.4.6"
#define Origem "C:\vertice_portatil"
#define OdmSetup Origem + "\extras\ODM_Setup.exe"

[Setup]
; o mesmo AppId de sempre: o Windows ve-o como o mesmo programa (atualiza, nao duplica)
AppId={{2C51AA21-AEE5-4FAB-B2A9-61718B9596F9}
AppName={#Nome}
AppVersion={#Versao}
AppVerName={#Nome} {#Versao}
AppPublisher=Iago
; Instala na pasta do utilizador: nao pede administrador e o programa pode gravar
; os seus dados (nuvens, projetos, resultados) dentro da propria pasta.
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Vertice
; nao reaproveita a pasta da instalacao anterior (a antiga chamava-se Consultop PointCloud)
UsePreviousAppDir=no
DefaultGroupName={#Nome}
DisableProgramGroupPage=yes
OutputDir=C:\vertice_instalador
OutputBaseFilename=Instalar Vertice {#Versao}
SetupIconFile={#Origem}\app\vertice.ico
UninstallDisplayIcon={app}\app\vertice.ico
UninstallDisplayName={#Nome}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "pt"; MessagesFile: "compiler:Languages\Portuguese.isl"

[Tasks]
Name: "atalho"; Description: "Criar um atalho no ambiente de trabalho"
#ifexist OdmSetup
Name: "odm"; Description: "Instalar o OpenDroneMap, para a Fotogrametria (ocupa alguns GB)"; Check: not OdmInstalado
#endif

[InstallDelete]
; atalhos do nome antigo
Type: files; Name: "{userdesktop}\Consultop PointCloud.lnk"
Type: filesandordirs; Name: "{userprograms}\Consultop PointCloud"
; ficheiros do nome antigo, se esta pasta ja os tiver
Type: files; Name: "{app}\app\consultop.iss"
Type: files; Name: "{app}\app\consultop.ico"
Type: files; Name: "{app}\app\consultop.png"
Type: files; Name: "{app}\app\Consultop PointCloud.bat"

[Files]
Source: "{#Origem}\python\*"; DestDir: "{app}\python"; Excludes: ".preparado"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#Origem}\app\*"; DestDir: "{app}\app"; Excludes: "__pycache__,.git,registo.txt,recentes.json,voos_recentes.json,config.json,fila.json,*.tmp,*.zip,editor_superficie.html,editor_regras.html,migrar_para_vertice.bat,consultop.*,Consultop PointCloud.bat"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#Origem}\potree\*"; DestDir: "{app}\potree"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#Origem}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "{#Origem}\LEIAME.md"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
#ifexist OdmSetup
; o instalador do ODM vai para uma pasta temporaria, corre e e apagado
Source: "{#OdmSetup}"; DestDir: "{tmp}"; Flags: deleteafterinstall nocompression; Tasks: odm
#endif

[Dirs]
Name: "{app}\dados"
Name: "{app}\projetos"
Name: "{app}\saidas"

[Icons]
Name: "{group}\{#Nome}"; Filename: "{app}\python\pythonw.exe"; Parameters: """{app}\app\janela.py"""; WorkingDir: "{app}"; IconFilename: "{app}\app\vertice.ico"
Name: "{group}\Desinstalar {#Nome}"; Filename: "{uninstallexe}"
Name: "{userdesktop}\{#Nome}"; Filename: "{app}\python\pythonw.exe"; Parameters: """{app}\app\janela.py"""; WorkingDir: "{app}"; IconFilename: "{app}\app\vertice.ico"; Tasks: atalho

[Run]
; Ajusta o Python a esta pasta (o que o conda-unpack faz) e marca como preparado
Filename: "{app}\python\Scripts\conda-unpack.exe"; WorkingDir: "{app}\python"; StatusMsg: "A preparar o Python..."; Flags: runhidden waituntilterminated
Filename: "{cmd}"; Parameters: "/c echo ok> ""{app}\python\.preparado"""; Flags: runhidden waituntilterminated
#ifexist OdmSetup
; O ODM tambem usa o Inno Setup: instala-se sem perguntas, numa pasta sem espacos (os .bat
; dele dao-se mal com espacos). shellexec: se ele pedir administrador, o Windows pergunta.
Filename: "{tmp}\ODM_Setup.exe"; Parameters: "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR=""{localappdata}\Programs\ODM"""; StatusMsg: "A instalar o OpenDroneMap (pode demorar alguns minutos)..."; Flags: shellexec waituntilterminated; Tasks: odm
#endif
Filename: "{app}\python\pythonw.exe"; Parameters: """{app}\app\janela.py"""; WorkingDir: "{app}"; Description: "Abrir o {#Nome}"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
; Arquivos criados pelo programa durante o uso (os dados do utilizador ficam)
Type: filesandordirs; Name: "{app}\app\__pycache__"
Type: files; Name: "{app}\app\registo.txt"
Type: files; Name: "{app}\app\recentes.json"
Type: files; Name: "{app}\app\voos_recentes.json"
Type: files; Name: "{app}\app\config.json"
Type: files; Name: "{app}\python\.preparado"

[Code]
const
  PASTA_ANTIGA = '{localappdata}\Programs\Consultop PointCloud';

// O ODM ja esta instalado (por este instalador ou a mao)? Entao nao se oferece outra vez.
function OdmInstalado: Boolean;
begin
  Result := FileExists(ExpandConstant('{localappdata}\Programs\ODM\run.bat')) or
            FileExists('C:\ODM\run.bat') or
            FileExists(ExpandConstant('{commonpf64}\ODM\run.bat'));
end;

// Ha uma instalacao com o nome antigo: avisa logo no inicio para fechar o programa
function InitializeSetup: Boolean;
begin
  Result := True;
  if DirExists(ExpandConstant(PASTA_ANTIGA)) then
    SuppressibleMsgBox('O Consultop PointCloud passou a chamar-se Vértice.' + #13#10#13#10 +
      'O instalador vai mudar os seus projetos, nuvens e resultados para a pasta nova do Vértice ' +
      'e depois apagar a pasta antiga.' + #13#10#13#10 +
      'Feche o programa antes de continuar.', mbInformation, MB_OK, IDOK);
end;

function PastaVazia(P: String): Boolean;
var
  R: TFindRec;
begin
  Result := True;
  if FindFirst(AddBackslash(P) + '*', R) then
  try
    repeat
      if (R.Name <> '.') and (R.Name <> '..') then begin
        Result := False;
        Break;
      end;
    until not FindNext(R);
  finally
    FindClose(R);
  end;
end;

// Muda um item (pasta ou ficheiro) da instalacao antiga para a nova. Nunca substitui nada que
// ja exista na pasta nova (so as pastas vazias que o instalador acabou de criar).
function Mudar(De, Para: String): Boolean;
begin
  Result := True;
  if not (DirExists(De) or FileExists(De)) then Exit;
  if DirExists(Para) then begin
    if PastaVazia(Para) then
      RemoveDir(Para)
    else begin
      Result := False;
      Exit;
    end;
  end else if FileExists(Para) then begin
    Result := False;
    Exit;
  end;
  Result := RenameFile(De, Para);
end;

procedure MigrarInstalacaoAntiga;
var
  Antiga, Nova, Falhas: String;
  Itens: array of String;
  I: Integer;
begin
  Antiga := RemoveBackslash(ExpandConstant(PASTA_ANTIGA));
  Nova := RemoveBackslash(ExpandConstant('{app}'));
  if (not DirExists(Antiga)) or (CompareText(Antiga, Nova) = 0) then Exit;
  SetArrayLength(Itens, 6);
  Itens[0] := 'projetos';
  Itens[1] := 'dados';
  Itens[2] := 'saidas';
  Itens[3] := 'extras';
  Itens[4] := 'app\config.json';
  Itens[5] := 'app\recentes.json';
  Falhas := '';
  for I := 0 to GetArrayLength(Itens) - 1 do
    if not Mudar(Antiga + '\' + Itens[I], Nova + '\' + Itens[I]) then
      Falhas := Falhas + #13#10 + '   ' + Itens[I];
  if Falhas = '' then
    DelTree(Antiga, True, True, True)
  else
    SuppressibleMsgBox('Os seus dados foram mudados para a pasta nova do Vértice, exceto:' + Falhas + #13#10#13#10 +
      'Esses ficaram na pasta antiga, que NAO foi apagada:' + #13#10 + Antiga + #13#10#13#10 +
      'Pode copia-los a mao para:' + #13#10 + Nova, mbInformation, MB_OK, IDOK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    MigrarInstalacaoAntiga;
end;
