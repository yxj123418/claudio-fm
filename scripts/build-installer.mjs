import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {prepareInstallationCatalog} from './installation-manifest.mjs';
const root=path.resolve(import.meta.dirname,'..');
const quote=value=>'"'+String(value).replaceAll('"','""')+'"';
export function installerScript({version,payloadDir,outputDir,icon,cleanupExe=path.join(root,'desktop-build','Claudio-Upgrade-Cleanup.exe'),catalogPath=path.join(root,'desktop-build','upgrade-catalog.json')}){
 if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error('Invalid installer version');
 return `#define AppVersion "${version}"
#define PayloadRoot ${quote(path.resolve(payloadDir))}
[Setup]
AppId=com.claudio.radio
AppName=Claudio
AppVersion={#AppVersion}
AppPublisher=Claudio contributors
DefaultDirName={localappdata}\\Programs\\Claudio
DefaultGroupName=Claudio
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableProgramGroupPage=yes
OutputDir=${quote(path.resolve(outputDir))}
OutputBaseFilename=Claudio-{#AppVersion}-Setup
SetupIconFile=${quote(path.resolve(icon))}
UninstallDisplayIcon={app}\\Claudio.exe
UninstallDisplayName=Claudio {#AppVersion}
Uninstallable=not IsQaInstall
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
RestartApplications=no
SetupMutex=ClaudioRadioSetup
VersionInfoVersion={#AppVersion}
VersionInfoDescription=Claudio Windows Installer
[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
[Files]
Source: ${quote(path.resolve(cleanupExe))}; DestDir: "{tmp}"; DestName: "Claudio-Upgrade-Cleanup.exe"; Flags: dontcopy
Source: ${quote(path.resolve(catalogPath))}; DestDir: "{tmp}"; DestName: "Claudio-Upgrade-Catalog.json"; Flags: dontcopy
Source: "{#PayloadRoot}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{group}\\Claudio"; Filename: "{app}\\Claudio.exe"; WorkingDir: "{app}"; Check: not IsQaInstall
Name: "{autodesktop}\\Claudio"; Filename: "{app}\\Claudio.exe"; WorkingDir: "{app}"; Tasks: desktopicon; Check: not IsQaInstall
[Run]
Filename: "{app}\\Claudio.exe"; Description: "{cm:LaunchProgram,Claudio}"; Flags: nowait postinstall skipifsilent; Check: not IsQaInstall
[Code]
var
  PreparedRoot: String;
  UpgradeReport: String;
function IsQaInstall: Boolean;
begin
  Result := ExpandConstant('{param:CLAUDIOQA|0}') = '1';
end;
function Quoted(const Value: String): String;
begin
  Result := '"' + Value + '"';
end;
function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := MemoDirInfo + NewLine + NewLine +
    'Upgrade cleanup is enabled: verified old program files are moved to the Windows Recycle Bin before replacement.' + NewLine +
    'Account settings, API keys, playlists, chat history and unrecognized personal files are preserved.' + NewLine +
    'Please exit Claudio from its tray menu. Locked, modified or unsafe paths stop installation; no application is force-closed.';
end;
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
  Params: String;
  ReportDir: String;
begin
  Result := '';
  if PreparedRoot = ExpandConstant('{app}') then Exit;
  ReportDir := ExpandConstant('{localappdata}\\Claudio\\InstallerLogs');
  if not ForceDirectories(ReportDir) then begin
    Result := 'Cannot create the upgrade report directory. Installation was stopped.';
    Exit;
  end;
  UpgradeReport := ReportDir + '\\upgrade-' + GetDateTimeString('yyyymmdd-hhnnss', '-', ':') + '-' + IntToStr(Random(1000000)) + '.json';
  ExtractTemporaryFile('Claudio-Upgrade-Cleanup.exe');
  ExtractTemporaryFile('Claudio-Upgrade-Catalog.json');
  Params := '--mode apply --root ' + Quoted(ExpandConstant('{app}')) +
    ' --catalog ' + Quoted(ExpandConstant('{tmp}\\Claudio-Upgrade-Catalog.json')) +
    ' --report ' + Quoted(UpgradeReport);
  WizardForm.StatusLabel.Caption := 'Verifying old program files and safe upgrade cleanup...';
  if not Exec(ExpandConstant('{tmp}\\Claudio-Upgrade-Cleanup.exe'), Params, '', SW_HIDE, ewWaitUntilTerminated, Code) then begin
    Result := 'Upgrade cleanup could not start. No new files were installed. Check Windows security policy; do not disable protection.';
    Exit;
  end;
  if Code <> 0 then begin
    Result := 'Safe upgrade cleanup stopped. Exit Claudio normally and check for modified files, locks or policy restrictions. Do not force-delete the installation directory.' + #13#10 +
      'Verified recycled files remain recoverable in the Recycle Bin. Details: ' + UpgradeReport;
    Exit;
  end;
  Log('Verified upgrade cleanup report: ' + UpgradeReport);
  PreparedRoot := ExpandConstant('{app}');
end;
`;
}
export async function buildInstaller(options){
 const candidates=[process.env.CLAUDIO_ISCC,process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs/Inno Setup 6/ISCC.exe'),process.env['ProgramFiles(x86)']&&path.join(process.env['ProgramFiles(x86)'],'Inno Setup 6/ISCC.exe')].filter(Boolean);
 const compiler=candidates.find(p=>fs.existsSync(p));if(!compiler)throw new Error('Inno Setup 6 compiler not found; no portable EXE will be substituted.');
 const csc=path.join(process.env.WINDIR||'C:/Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');
 if(!fs.existsSync(csc))throw new Error('Windows .NET Framework compiler required to build the native upgrade helper.');
 const cleanupExe=path.join(options.buildDir,'Claudio-Upgrade-Cleanup.exe');
 await new Promise((resolve,reject)=>{const child=spawn(csc,['/nologo','/target:winexe','/platform:x64','/out:'+cleanupExe,'/reference:System.Web.Extensions.dll','/reference:Microsoft.CSharp.dll',path.join(root,'desktop','installer-upgrade','UpgradeCleanup.cs')],{windowsHide:true,stdio:'inherit'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Native upgrade helper build failed: '+code)));});
 const catalogPath=path.join(options.buildDir,'upgrade-catalog.json');
 const historyDir=options.historyDir||path.join(root,'desktop','upgrade-manifests');
 prepareInstallationCatalog({...options,historyDir,catalogPath});
 const script=path.join(options.buildDir,'Claudio-Setup.iss');fs.mkdirSync(options.outputDir,{recursive:true});fs.writeFileSync(script,installerScript({...options,catalogPath,cleanupExe}));
 await new Promise((resolve,reject)=>{const child=spawn(compiler,[script],{windowsHide:true,stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(new Error('Installer build failed: '+code)));});
 const target=path.join(options.outputDir,'Claudio-'+options.version+'-Setup.exe');if(!fs.existsSync(target))throw new Error('Installer output missing');return target;
}
