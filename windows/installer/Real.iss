; Real-Setup.exe: installs Real for the current user, without administrator rights, in %LOCALAPPDATA%\Programs\Real
; (APP.md, "Windows"). Built by windows\build.ps1, which passes the version and the folders:
;   ISCC /DAppVersion=0.9.0 /DStageDir=... /DOutputDir=... /DWebView2Setup=... /DIconFile=... /DSmallImages=... /DLargeImages=... Real.iss
;
; The icon and pictures are Real's (windows\icon.ps1): SetupIconFile is Setup's and the uninstaller's icon, WizardImageFile the
; picture on the Finished page, WizardSmallImageFile the one at the top of the other pages.
; An update runs the same installer silently (/SILENT /RELAUNCH): it asks the running Real to quit, replaces the app
; and starts it again. Settings and chats live outside the app folder and are kept, also on uninstall.

#ifndef AppVersion
  #error Pass /DAppVersion=x.y.z (windows\build.ps1 does)
#endif

[Setup]
; Never change AppId: it is how an update finds the installed app.
AppId={{910068F4-A7EB-4B85-AE79-028AA37A2618}
AppName=Real
AppVersion={#AppVersion}
AppVerName=Real {#AppVersion}
AppPublisher=Real
AppPublisherURL=https://github.com/RazinAleksandr/real-app
AppSupportURL=https://github.com/RazinAleksandr/real-app/issues
AppUpdatesURL=https://github.com/RazinAleksandr/real-app/releases
AppCopyright=MIT License
VersionInfoVersion={#AppVersion}.0
VersionInfoProductName=Real
VersionInfoProductVersion={#AppVersion}
VersionInfoProductTextVersion={#AppVersion}
VersionInfoTextVersion={#AppVersion}
VersionInfoDescription=Real Setup
VersionInfoCompany=Real
PrivilegesRequired=lowest
DefaultDirName={autopf}\Real
DisableDirPage=auto
DisableProgramGroupPage=yes
DisableReadyPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Windows 10 1903 and later ship .NET Framework 4.8, which Real.exe runs on.
MinVersion=10.0.18362
OutputDir={#OutputDir}
OutputBaseFilename=Real-Setup
SetupIconFile={#IconFile}
WizardImageFile={#LargeImages}
WizardSmallImageFile={#SmallImages}
WizardStyle=modern
UninstallDisplayIcon={app}\Real.exe
UninstallDisplayName=Real
Compression=lzma2/ultra64
SolidCompression=yes
; Files still in use after Real quit (a chat's terminal helper, say) are closed by Windows' Restart Manager.
CloseApplications=yes
RestartApplications=no
SetupMutex=Real-Setup
SetupLogging=yes
ShowLanguageDialog=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "startup"; Description: "Start Real in the notification area when I sign in"; GroupDescription: "Startup:"; Flags: unchecked

[InstallDelete]
; The bundled server and web UI are replaced whole, so no file of an older version stays behind.
Type: filesandordirs; Name: "{app}\resources"
Type: filesandordirs; Name: "{app}\runtimes"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#WebView2Setup}"; Flags: dontcopy

[Icons]
Name: "{autoprograms}\Real"; Filename: "{app}\Real.exe"; AppUserModelID: "Real.App"
Name: "{autodesktop}\Real"; Filename: "{app}\Real.exe"; AppUserModelID: "Real.App"; Tasks: desktopicon

[Run]
Filename: "{app}\Real.exe"; Description: "{cm:LaunchProgram,Real}"; Flags: nowait postinstall skipifsilent
; An update started from Real (/RELAUNCH) starts the new version when it is done.
Filename: "{app}\Real.exe"; Flags: nowait; Check: Relaunch

[UninstallRun]
Filename: "{app}\Real.exe"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "QuitReal"

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\Real\Update"

[Code]
const
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';
  ApprovedKey = 'Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run';
  WebView2Key = 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function Relaunch: Boolean;
var
  i: Integer;
begin
  Result := False;
  for i := 1 to ParamCount do
    if CompareText(ParamStr(i), '/RELAUNCH') = 0 then Result := True;
end;

{ The WebView2 runtime as Microsoft says to detect it: a version under EdgeUpdate, for the machine or the user. }
function HasVersion(Root: Integer; Key: String): Boolean;
var
  v: String;
begin
  Result := RegQueryStringValue(Root, Key, 'pv', v) and (v <> '') and (v <> '0.0.0.0');
end;

function WebView2Installed: Boolean;
begin
  Result := HasVersion(HKLM32, WebView2Key) or HasVersion(HKLM64, WebView2Key) or HasVersion(HKCU, WebView2Key);
end;

{ Asks a running Real to quit (Real.exe --quit waits until it has), then waits for its mutex to go. }
function QuitRunningReal: Boolean;
var
  code, waited: Integer;
  exe: String;
begin
  Result := True;
  if not CheckForMutexes('Real-App') then exit;
  exe := ExpandConstant('{app}\Real.exe');
  Log('Real is running: asking it to quit');
  if FileExists(exe) then
    Exec(exe, '--quit', '', SW_HIDE, ewWaitUntilTerminated, code);
  waited := 0;
  while CheckForMutexes('Real-App') and (waited < 30000) do
  begin
    Sleep(250);
    waited := waited + 250;
  end;
  Result := not CheckForMutexes('Real-App');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  code: Integer;
begin
  Result := '';
  if not QuitRunningReal then
  begin
    Result := 'Real is still running. Quit it from its icon in the notification area (Quit Real), then run Setup again.';
    exit;
  end;
  if not WebView2Installed then
  begin
    Log('WebView2 runtime not found: installing it');
    ExtractTemporaryFile('MicrosoftEdgeWebview2Setup.exe');
    Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebview2Setup.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, code);
    Log(Format('WebView2 bootstrapper exited with %d', [code]));
    if not WebView2Installed then
      Result := 'Real needs the Microsoft Edge WebView2 Runtime, and it could not be installed (it is downloaded from Microsoft, so this needs the internet). ' +
        'Install it from https://developer.microsoft.com/microsoft-edge/webview2/ and run Setup again.';
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  { Only when the user saw the choice: a silent update keeps whatever Launch at Login is now. }
  if (CurStep = ssPostInstall) and not WizardSilent and WizardIsTaskSelected('startup') then
  begin
    RegWriteStringValue(HKCU, RunKey, 'Real', '"' + ExpandConstant('{app}\Real.exe') + '" --background');
    RegDeleteValue(HKCU, ApprovedKey, 'Real');
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    RegDeleteValue(HKCU, RunKey, 'Real');
    RegDeleteValue(HKCU, ApprovedKey, 'Real');
  end;
end;
