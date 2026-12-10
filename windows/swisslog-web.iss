; SWISSLOG Web — installateur Windows (Inno Setup 6)
; Construit par .github/workflows/windows.yml : node\ (Node.js 24), app\ (programme), winsw\ (service Windows), data-init\ (cty.dat…)
#ifndef AppVersion
  #define AppVersion "0.0"
#endif
[Setup]
AppId={{6F0E2B1D-5A54-4C2B-9B7E-53574C4F4757}
AppName=SWISSLOG Web
AppVersion={#AppVersion}
AppPublisher=ON6DP
AppPublisherURL=https://github.com/on6dp/Web-Swisslog
DefaultDirName={autopf}\SWISSLOG Web
DefaultGroupName=SWISSLOG Web
DisableProgramGroupPage=yes
OutputDir=..\dist
OutputBaseFilename=SWISSLOG-Web-Setup-{#AppVersion}
Compression=lzma2/ultra
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
WizardStyle=modern
SetupIconFile=swisslog.ico
UninstallDisplayIcon={app}\swisslog.ico
MinVersion=10.0

[Languages]
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "de"; MessagesFile: "compiler:Languages\German.isl"
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "pt"; MessagesFile: "compiler:Languages\Portuguese.isl"
Name: "nl"; MessagesFile: "compiler:Languages\Dutch.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Dirs]
Name: "{commonappdata}\SWISSLOG Web\data"; Flags: uninsneveruninstall
Name: "{commonappdata}\SWISSLOG Web\logs"

[Files]
Source: "..\build\node\*"; DestDir: "{app}\node"; Flags: ignoreversion recursesubdirs
Source: "..\build\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs
Source: "..\build\winsw\SWISSLOG-Web-Service.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\build\data-init\*"; DestDir: "{commonappdata}\SWISSLOG Web\data"; Flags: onlyifdoesntexist uninsneveruninstall skipifsourcedoesntexist recursesubdirs
Source: "SWISSLOG Web.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "swisslog.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "LISEZMOI.txt"; DestDir: "{app}"; Flags: ignoreversion isreadme

[Icons]
Name: "{group}\SWISSLOG Web"; Filename: "{code:LaunchExe}"; Parameters: "{code:LaunchArgs}"; WorkingDir: "{app}"; IconFilename: "{app}\swisslog.ico"
Name: "{group}\Dossier des données"; Filename: "{commonappdata}\SWISSLOG Web"
Name: "{group}\Lisez-moi"; Filename: "{app}\LISEZMOI.txt"
Name: "{group}\{cm:UninstallProgram,SWISSLOG Web}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\SWISSLOG Web"; Filename: "{code:LaunchExe}"; Parameters: "{code:LaunchArgs}"; WorkingDir: "{app}"; IconFilename: "{app}\swisslog.ico"; Tasks: desktopicon

[Run]
Filename: "{code:LaunchExe}"; Parameters: "{code:LaunchArgs}"; WorkingDir: "{app}"; Description: "Ouvrir SWISSLOG Web"; Flags: postinstall nowait skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{app}\SWISSLOG-Web-Service.exe"; Parameters: "stop"; Flags: runhidden waituntilterminated; RunOnceId: "stop"
Filename: "{app}\SWISSLOG-Web-Service.exe"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "uninst"

[Code]
var P: TInputQueryWizardPage;

function Xml(S: String): String;
begin
  StringChangeEx(S, '&', '&amp;', True); StringChangeEx(S, '<', '&lt;', True); StringChangeEx(S, '>', '&gt;', True); StringChangeEx(S, '"', '&quot;', True);
  Result := S;
end;

// Lanceur : le navigateur par défaut de Windows — Chrome ou Edge en fenêtre d'application, sinon (Firefox…) le navigateur par défaut (explorer.exe + adresse).
// Plus de script .vbs : certains antivirus (AVG…) ou Windows avec VBScript désactivé l'empêchaient de s'ouvrir.
function FindBrowser(Exe, Sub: String): String;
var S: String;
begin
  Result := '';
  if RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\' + Exe, '', S) and FileExists(RemoveQuotes(S)) then begin Result := RemoveQuotes(S); exit; end;
  if RegQueryStringValue(HKCU, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\' + Exe, '', S) and FileExists(RemoveQuotes(S)) then begin Result := RemoveQuotes(S); exit; end;
  S := ExpandConstant('{commonpf32}\') + Sub + '\' + Exe; if FileExists(S) then begin Result := S; exit; end;
  S := ExpandConstant('{commonpf64}\') + Sub + '\' + Exe; if FileExists(S) then begin Result := S; exit; end;
  S := ExpandConstant('{localappdata}\') + Sub + '\' + Exe; if FileExists(S) then begin Result := S; exit; end;
end;

function AppUrl(): String;
begin
  Result := 'http://localhost:' + Trim(P.Values[2]) + '/';
end;

// navigateur par défaut de Windows (choix de l'utilisateur) : ChromeHTML → Chrome, MSEdgeHTM → Edge, autre (Firefox…) → navigateur par défaut
function DefaultProgId(): String;
var S: String;
begin
  Result := '';
  if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice', 'ProgId', S) then Result := Lowercase(S);
end;

function LaunchExe(Param: String): String;
var D: String;
begin
  D := DefaultProgId(); Result := '';
  if Pos('chrome', D) > 0 then Result := FindBrowser('chrome.exe', 'Google\Chrome\Application')
  else if Pos('msedge', D) > 0 then Result := FindBrowser('msedge.exe', 'Microsoft\Edge\Application')
  else if D = '' then begin
    Result := FindBrowser('chrome.exe', 'Google\Chrome\Application');
    if Result = '' then Result := FindBrowser('msedge.exe', 'Microsoft\Edge\Application');
  end;
  if Result = '' then Result := ExpandConstant('{win}\explorer.exe');
end;

function LaunchArgs(Param: String): String;
begin
  if Pos('explorer.exe', Lowercase(LaunchExe(''))) > 0 then Result := AppUrl() else Result := '--app=' + AppUrl();
end;

procedure InitializeWizard;
begin
  P := CreateInputQueryPage(wpSelectDir, 'Votre station', 'Indicatif, locator et port du log',
    'Ces réglages peuvent être modifiés plus tard en relançant l''installateur.');
  P.Add('Indicatif (ex. ON6DP) :', False);
  P.Add('Locator (ex. JO20SM) :', False);
  P.Add('Port local (par défaut 9100) :', False);
  P.Values[0] := GetPreviousData('Call', '');
  P.Values[1] := GetPreviousData('Grid', '');
  P.Values[2] := GetPreviousData('Port', '9100');
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'Call', P.Values[0]);
  SetPreviousData(PreviousDataKey, 'Grid', P.Values[1]);
  SetPreviousData(PreviousDataKey, 'Port', P.Values[2]);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var n: Integer;
begin
  Result := True;
  if CurPageID = P.ID then begin
    P.Values[0] := Uppercase(Trim(P.Values[0])); P.Values[1] := Trim(P.Values[1]);
    if Length(P.Values[0]) < 3 then begin MsgBox('Indiquez votre indicatif.', mbError, MB_OK); Result := False; exit; end;
    n := StrToIntDef(Trim(P.Values[2]), 0);
    if (n < 1024) or (n > 65535) then begin MsgBox('Port entre 1024 et 65535.', mbError, MB_OK); Result := False; end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var rc: Integer;
begin
  { mise à jour : on arrête le service avant de remplacer les fichiers }
  if FileExists(ExpandConstant('{app}\SWISSLOG-Web-Service.exe')) then begin
    Exec(ExpandConstant('{app}\SWISSLOG-Web-Service.exe'), 'stop', '', SW_HIDE, ewWaitUntilTerminated, rc);
    Exec(ExpandConstant('{app}\SWISSLOG-Web-Service.exe'), 'uninstall', '', SW_HIDE, ewWaitUntilTerminated, rc);
    Sleep(1500);
  end;
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var x, d: String; rc: Integer;
begin
  if CurStep = ssPostInstall then begin
    d := ExpandConstant('{commonappdata}\SWISSLOG Web');
    x := '<service>' + #13#10 +
      '  <id>SWISSLOGWeb</id>' + #13#10 +
      '  <name>SWISSLOG Web</name>' + #13#10 +
      '  <description>SWISSLOG Web : log radioamateur (http://localhost:' + Trim(P.Values[2]) + ')</description>' + #13#10 +
      '  <executable>%BASE%\node\node.exe</executable>' + #13#10 +
      '  <arguments>--disable-warning=ExperimentalWarning "%BASE%\app\server.js"</arguments>' + #13#10 +
      '  <workingdirectory>%BASE%\app</workingdirectory>' + #13#10 +
      '  <env name="PORT" value="' + Trim(P.Values[2]) + '"/>' + #13#10 +
      '  <env name="HOST" value="127.0.0.1"/>' + #13#10 +
      '  <env name="MY_CALL" value="' + Xml(P.Values[0]) + '"/>' + #13#10 +
      '  <env name="MY_GRID" value="' + Xml(P.Values[1]) + '"/>' + #13#10 +
      '  <env name="DATA_DIR" value="' + Xml(d) + '\data"/>' + #13#10 +
      '  <env name="SWL_WINDOWS" value="1"/>' + #13#10 +
      '  <logpath>' + Xml(d) + '\logs</logpath>' + #13#10 +
      '  <log mode="roll-by-size"><sizeThreshold>2048</sizeThreshold><keepFiles>3</keepFiles></log>' + #13#10 +
      '  <onfailure action="restart" delay="5 sec"/>' + #13#10 +
      '  <startmode>Automatic</startmode>' + #13#10 +
      '</service>' + #13#10;
    SaveStringToFile(ExpandConstant('{app}\SWISSLOG-Web-Service.xml'), x, False);
    SaveStringToFile(ExpandConstant('{app}\port.txt'), Trim(P.Values[2]), False);
    Exec(ExpandConstant('{app}\SWISSLOG-Web-Service.exe'), 'install', '', SW_HIDE, ewWaitUntilTerminated, rc);
    Exec(ExpandConstant('{app}\SWISSLOG-Web-Service.exe'), 'start', '', SW_HIDE, ewWaitUntilTerminated, rc);
    Sleep(2500);
  end;
end;
