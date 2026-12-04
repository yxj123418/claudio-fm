# Windows PowerShell 5.1. No deletion on import; Apply is restricted to verified product manifests.
param(
 [ValidateSet('Library','Plan','Apply','SelfTest')][string]$Mode='Library',
 [string]$InstallRoot,
 [string]$CatalogPath,
 [string]$ReportPath
)
Set-StrictMode -Version 2
$ErrorActionPreference='Stop'
function Assert-NoRedirect([string]$Path) {
 $full=[IO.Path]::GetFullPath($Path)
 $cur=$full
 while($cur){
  if(Test-Path -LiteralPath $cur){$item=Get-Item -LiteralPath $cur -Force;if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Link or junction is not allowed: $cur"}}
  $parent=[IO.Directory]::GetParent($cur);if($null -eq $parent){break};$cur=$parent.FullName
 }
 return $full
}
function Assert-InstallRoot([string]$Path){
 if(-not [IO.Path]::IsPathRooted($Path)){throw 'Installation path must be absolute.'}
 $root=(Assert-NoRedirect $Path).TrimEnd('\')
 if($root.Length -lt 4 -or $root.StartsWith('\\') -or $root -match '(?i)\\(?:Windows|\$Recycle\.Bin)(?:\\|$)'){throw 'Unsafe installation root.'}
 foreach($known in @($env:USERPROFILE,$env:APPDATA,$env:LOCALAPPDATA,$env:ProgramFiles,${env:ProgramFiles(x86)})){
  if($known -and $root.Equals($known.TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase)){throw 'A shared system/user directory cannot be an installation root.'}
 }
 if($env:APPDATA -and $root.StartsWith($env:APPDATA.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Roaming user data is protected.'}
 return $root
}
function Resolve-ProductPath([string]$Root,[string]$Relative){
 if(-not $Relative -or $Relative -match '(^|/)(\.|\.\.|\.env(?:\..*)?|\.git|user|db|\.repair)(/|$)' -or $Relative -match '[:\\\x00-\x1f]' -or $Relative.StartsWith('/') -or $Relative.EndsWith('/') -or $Relative -match '//'){throw "Unsafe manifest entry: $Relative"}
 $full=Assert-NoRedirect (Join-Path $Root $Relative.Replace('/','\'))
 if(-not $full.StartsWith($Root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Manifest entry leaves installation root.'}
 return $full
}
function Get-SafeInventory([string]$Root){
 $files=[Collections.Generic.List[object]]::new();$dirs=[Collections.Generic.List[string]]::new()
 if(Test-Path -LiteralPath $Root){
  $stack=[Collections.Generic.Stack[string]]::new();$stack.Push($Root)
  while($stack.Count){
   $dir=$stack.Pop();$null=Assert-NoRedirect $dir
   foreach($item in Get-ChildItem -LiteralPath $dir -Force){
    $null=Assert-NoRedirect $item.FullName
    if($item.PSIsContainer){$dirs.Add($item.FullName);$stack.Push($item.FullName)}else{$files.Add($item)}
   }
  }
 }
 return [pscustomobject]@{Files=@($files.ToArray());Directories=@($dirs.ToArray())}
}
function Test-Entry([string]$Full,$Entry){
 if(-not(Test-Path -LiteralPath $Full -PathType Leaf)){return $false}
 $i=Get-Item -LiteralPath $Full -Force
 return ($i.Length -eq [long]$Entry.size -and (Get-FileHash -LiteralPath $Full -Algorithm SHA256).Hash -eq $Entry.sha256)
}
function Get-UpgradePlan([string]$Root,[string]$CatalogFile){
 $Root=Assert-InstallRoot $Root
 $null=Assert-NoRedirect $CatalogFile
 $catalog=Get-Content -LiteralPath $CatalogFile -Raw | ConvertFrom-Json
 if($catalog.schemaVersion -ne 1 -or $catalog.product -ne 'com.claudio.radio'){throw 'Unsupported upgrade catalog.'}
 foreach($release in @($catalog.releases)){
  if($release.product -ne 'com.claudio.radio' -or $release.version -notmatch '^\d+\.\d+\.\d+$' -or $release.manifestSha256 -notmatch '^[a-fA-F0-9]{64}$'){throw 'Invalid trusted manifest.'}
  $seen=@{}
  foreach($entry in @($release.files)){
   $null=Resolve-ProductPath $Root $entry.path
   if($seen.ContainsKey($entry.path) -or $entry.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or [long]$entry.size -lt 0){throw 'Invalid or duplicate manifest file.'}
   $seen[$entry.path]=$true
  }
 }
 $new=@($catalog.releases | Where-Object version -eq $catalog.newVersion)
 if($new.Count -ne 1){throw 'New version manifest missing or ambiguous.'}
 $inventory=Get-SafeInventory $Root
 $installedManifest=Join-Path $Root '.claudio-install-manifest.json'
 $old=$null
 if(Test-Path -LiteralPath $installedManifest){
  $hash=(Get-FileHash -LiteralPath $installedManifest -Algorithm SHA256).Hash
  $matches=@($catalog.releases | Where-Object manifestSha256 -eq $hash)
  if($matches.Count -ne 1){throw 'Unknown or modified installation manifest. No files changed.'}
  $old=$matches[0]
 }elseif(Test-Path -LiteralPath (Join-Path $Root 'resources\app.asar')){
  $hash=(Get-FileHash -LiteralPath (Join-Path $Root 'resources\app.asar') -Algorithm SHA256).Hash
  $matches=@($catalog.releases | Where-Object {@($_.files | Where-Object {$_.path -eq 'resources/app.asar' -and $_.sha256 -eq $hash}).Count -eq 1})
  if($matches.Count -ne 1){throw 'This old application build is not recognized. No files changed.'}
  $old=$matches[0]
 }
 $candidates=[Collections.Generic.List[object]]::new();$byPath=@{}
 if($null -ne $old){
  foreach($entry in @($old.files)){
   $full=Resolve-ProductPath $Root $entry.path
   if(Test-Path -LiteralPath $full){
    if(-not(Test-Entry $full $entry)){throw "Modified or unexpected old application file: $($entry.path). No files changed."}
    $candidate=[pscustomobject]@{path=$entry.path;full=$full;size=[long]$entry.size;sha256=$entry.sha256}
    $candidates.Add($candidate);$byPath[$full]=$candidate
   }
  }
  if(Test-Path -LiteralPath $installedManifest){
   $info=Get-Item -LiteralPath $installedManifest
   $candidate=[pscustomobject]@{path='.claudio-install-manifest.json';full=$installedManifest;size=$info.Length;sha256=$old.manifestSha256}
   $candidates.Add($candidate);$byPath[$installedManifest]=$candidate
  }
 }
 foreach($entry in @($new[0].files)){
  $full=Resolve-ProductPath $Root $entry.path
  if((Test-Path -LiteralPath $full) -and -not $byPath.ContainsKey($full)){throw "New installation would overwrite an unowned file: $($entry.path). No files changed."}
 }
 foreach($candidate in $candidates){
  # Probe all locks before changing any file; never close a user application.
  $handle=[IO.File]::Open($candidate.full,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);$handle.Dispose()
 }
 $groups=[Collections.Generic.List[object]]::new();$grouped=@{}
 foreach($dir in @($inventory.Directories | Where-Object {([IO.Directory]::GetParent($_).FullName) -eq $Root})){
  $prefix=$dir+'\';$inside=@($inventory.Files | Where-Object {$_.FullName.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)})
  $known=@($inside | Where-Object {$byPath.ContainsKey($_.FullName)})
  $knownDirs=@{}
  foreach($file in $known){$p=[IO.Directory]::GetParent($file.FullName);while($p -and $p.FullName.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){$knownDirs[$p.FullName]=$true;$p=$p.Parent}}
  $foreignDirs=@($inventory.Directories | Where-Object {$_.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -and -not $knownDirs.ContainsKey($_)})
  if($inside.Count -gt 0 -and $inside.Count -eq $known.Count -and $foreignDirs.Count -eq 0){
   $groups.Add([pscustomobject]@{full=$dir;relative=$dir.Substring($Root.Length+1);files=$known.Count;bytes=[long](($known|Measure-Object Length -Sum).Sum)})
   foreach($f in $known){$grouped[$f.FullName]=$true}
  }
 }
 foreach($candidate in $candidates){if(-not $grouped.ContainsKey($candidate.full)){$groups.Add([pscustomobject]@{full=$candidate.full;relative=$candidate.path;files=1;bytes=$candidate.size})}}
 $preserved=@($inventory.Files | Where-Object {-not $byPath.ContainsKey($_.FullName)} | ForEach-Object {$_.FullName.Substring($Root.Length+1)})
 return [pscustomobject]@{Root=$Root;OldVersion=$(if($old){$old.version}else{$null});NewVersion=$catalog.newVersion;Candidates=@($candidates.ToArray());Groups=@($groups.ToArray());Preserved=$preserved;FileCount=$candidates.Count;Bytes=[long](($candidates|Measure-Object size -Sum).Sum)}
}
function Initialize-RecycleApi {
 if('ClaudioUpgrade.RecycleApi' -as [type]){return}
 Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
namespace ClaudioUpgrade {
 [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 public interface IFileOperation {
  [PreserveSig]int Advise(IntPtr s,out uint c); [PreserveSig]int Unadvise(uint c);
  [PreserveSig]int SetOperationFlags(uint f); [PreserveSig]int SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)]string m);
  [PreserveSig]int SetProgressDialog(IntPtr d); [PreserveSig]int SetProperties(IntPtr p); [PreserveSig]int SetOwnerWindow(IntPtr w);
  [PreserveSig]int ApplyPropertiesToItem(IntPtr i); [PreserveSig]int ApplyPropertiesToItems(IntPtr i);
  [PreserveSig]int RenameItem(IntPtr i,[MarshalAs(UnmanagedType.LPWStr)]string n,IntPtr s); [PreserveSig]int RenameItems(IntPtr i,[MarshalAs(UnmanagedType.LPWStr)]string n);
  [PreserveSig]int MoveItem(IntPtr i,IntPtr d,[MarshalAs(UnmanagedType.LPWStr)]string n,IntPtr s); [PreserveSig]int MoveItems(IntPtr i,IntPtr d);
  [PreserveSig]int CopyItem(IntPtr i,IntPtr d,[MarshalAs(UnmanagedType.LPWStr)]string n,IntPtr s); [PreserveSig]int CopyItems(IntPtr i,IntPtr d);
  [PreserveSig]int DeleteItem(IntPtr i,IntPtr s); [PreserveSig]int DeleteItems(IntPtr i);
  [PreserveSig]int NewItem(IntPtr d,uint a,[MarshalAs(UnmanagedType.LPWStr)]string n,[MarshalAs(UnmanagedType.LPWStr)]string t,IntPtr s);
  [PreserveSig]int PerformOperations(); [PreserveSig]int GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)]out bool a);
 }
 public static class RecycleApi {
  [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=true)] static extern int SHCreateItemFromParsingName(string p,IntPtr b,ref Guid g,out IntPtr i);
  public static void Recycle(string p){
   var op=(IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));IntPtr i=IntPtr.Zero;
   try{var g=new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(p,IntPtr.Zero,ref g,out i));
    Marshal.ThrowExceptionForHR(op.SetOperationFlags(0x40|0x10|0x4|0x400|0x4000|0x80000|0x100000|0x20000000|0x2000));
    Marshal.ThrowExceptionForHR(op.DeleteItem(i,IntPtr.Zero));Marshal.ThrowExceptionForHR(op.PerformOperations());bool aborted;Marshal.ThrowExceptionForHR(op.GetAnyOperationsAborted(out aborted));if(aborted)throw new Exception("Windows cancelled recycling.");
   }finally{if(i!=IntPtr.Zero)Marshal.Release(i);Marshal.FinalReleaseComObject(op);}
  }
 }
}
"@
}
function Get-RecycleRoot([string]$Original){
 $volume=[IO.Path]::GetPathRoot($Original)
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 return Join-Path (Join-Path $volume '$Recycle.Bin') $sid
}
function Get-TreeStamp([string]$Root){
 $null=Assert-NoRedirect $Root;$item=Get-Item -LiteralPath $Root -Force;$lines=[Collections.Generic.List[string]]::new()
 if($item.PSIsContainer){$inventory=Get-SafeInventory $Root;foreach($d in $inventory.Directories){$lines.Add('D|'+$d.Substring($Root.Length+1))};$files=$inventory.Files}else{$files=@($item)}
 [long]$bytes=0
 foreach($f in $files){$rel=if($item.PSIsContainer){$f.FullName.Substring($Root.Length+1)}else{'.'};$bytes+=$f.Length;$lines.Add('F|'+$rel+'|'+$f.Length+'|'+(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash)}
 $text=@($lines|Sort-Object)-join "`n";$sha=[Security.Cryptography.SHA256]::Create()
 try{$hash=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))).Replace('-','')}finally{$sha.Dispose()}
 return [pscustomobject]@{Files=@($files).Count;Bytes=$bytes;Digest=$hash}
}
function Read-RecycleRecord([string]$File){
 $null=Assert-NoRedirect $File;$b=[IO.File]::ReadAllBytes($File)
 if($b.Length -lt 28){return $null};$v=[BitConverter]::ToInt64($b,0)
 if($v -eq 2){$length=[BitConverter]::ToInt32($b,24);if($length -lt 1){return $null};$name=[Text.Encoding]::Unicode.GetString($b,28,[Math]::Min($length*2,$b.Length-28)).TrimEnd([char]0)}
 elseif($v -eq 1){$name=[Text.Encoding]::Unicode.GetString($b,24,$b.Length-24).TrimEnd([char]0)}else{return $null}
 return [pscustomobject]@{Original=$name;Index=$File;Payload=Join-Path ([IO.Path]::GetDirectoryName($File)) ('$R'+[IO.Path]::GetFileName($File).Substring(2))}
}
function Find-ShellRecycleItem([string]$Payload){
 $shell=New-Object -ComObject Shell.Application;$folder=$shell.NameSpace(10)
 foreach($item in $folder.Items()){if($item.Path.Equals($Payload,[StringComparison]::OrdinalIgnoreCase)){return $item}}
 return $null
}
function Move-VerifiedProductToRecycle([string]$Root,[string]$Target){
 $root=Assert-InstallRoot $Root;$target=Assert-NoRedirect $Target
 if(-not $target.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Recycle target is outside the approved root.'}
 $stamp=Get-TreeStamp $target;$recycle=Get-RecycleRoot $target;$known=@{}
 if(Test-Path -LiteralPath $recycle){$null=Assert-NoRedirect $recycle;foreach($i in Get-ChildItem -LiteralPath $recycle -Force -File -Filter '$I*'){$known[$i.Name]=$true}}
 Initialize-RecycleApi;[ClaudioUpgrade.RecycleApi]::Recycle($target)
 $record=$null
 for($attempt=0;$attempt -lt 40 -and $null -eq $record;$attempt++){
  if(Test-Path -LiteralPath $recycle){foreach($i in Get-ChildItem -LiteralPath $recycle -Force -File -Filter '$I*'){
   if(-not $known.ContainsKey($i.Name)){$r=Read-RecycleRecord $i.FullName;if($r -and $r.Original.Equals($target,[StringComparison]::OrdinalIgnoreCase)){$record=$r;break}}
  }}
  if($null -eq $record){Start-Sleep -Milliseconds 100}
 }
 if($null -eq $record -or (Test-Path -LiteralPath $target) -or -not(Test-Path -LiteralPath $record.Payload)){throw 'Recycle verification failed; installation stopped.'}
 if((Get-TreeStamp $record.Payload).Digest -ne $stamp.Digest -or $null -eq (Find-ShellRecycleItem $record.Payload)){throw 'Recycled contents could not be verified; installation stopped.'}
 return [pscustomobject]@{Original=$record.Original;Index=$record.Index;Payload=$record.Payload;Files=$stamp.Files;Bytes=$stamp.Bytes;Digest=$stamp.Digest;Verified=$true}
}
function Restore-Probe($Record){
 if(Test-Path -LiteralPath $Record.Original){throw 'Probe restoration would overwrite a file.'}
 $item=Find-ShellRecycleItem $Record.Payload;if($null -eq $item){throw 'Recycle probe missing.'}
 $item.InvokeVerb('undelete')
 for($i=0;$i -lt 60;$i++){if((Test-Path -LiteralPath $Record.Original) -and -not(Test-Path -LiteralPath $Record.Payload) -and $null -eq (Find-ShellRecycleItem $Record.Payload)){break};Start-Sleep -Milliseconds 100}
 if(-not(Test-Path -LiteralPath $Record.Original) -or (Test-Path -LiteralPath $Record.Payload) -or $null -ne (Find-ShellRecycleItem $Record.Payload) -or (Get-TreeStamp $Record.Original).Digest -ne $Record.Digest){throw 'Recycle/restore probe did not complete; no product files will be touched.'}
 # A stale $I without its $R content is not a restoration failure.
 return $true
}
function Test-RecycleRoundTrip([string]$Parent){
 $parent=Assert-InstallRoot $Parent
 $root=Join-Path $parent ('.claudio-recycle-probe-'+[guid]::NewGuid().ToString('N'))
 $null=New-Item -ItemType Directory -Path $root
 $file=Join-Path $root 'sample.txt';[IO.File]::WriteAllText($file,'Claudio disposable recycle verification')
 $dir=Join-Path $root 'nested';$null=New-Item -ItemType Directory -Path (Join-Path $dir 'child');[IO.File]::WriteAllText((Join-Path $dir 'child\sample.txt'),'Claudio nested recycle verification')
 foreach($target in @($file,$dir)){$record=Move-VerifiedProductToRecycle $root $target;$null=Restore-Probe $record}
 return [pscustomobject]@{Passed=$true;Path=$root;Files=2;Restored=$true}
}
function Save-UpgradeReport($Report,[string]$Path){
 $path=Assert-NoRedirect $Path;$parent=Assert-NoRedirect ([IO.Path]::GetDirectoryName($path))
 if(-not(Test-Path -LiteralPath $parent)){$null=New-Item -ItemType Directory -Path $parent -Force}
 $Report | ConvertTo-Json -Depth 9 | Set-Content -LiteralPath $path -Encoding UTF8
}
function Invoke-UpgradeCleanup([string]$Root,[string]$Catalog,[string]$OutFile,[switch]$PlanOnly){
 $report=[ordered]@{schemaVersion=1;ok=$false;mode=$(if($PlanOnly){'plan'}else{'apply'});installRoot=$Root;recycled=@();error=$null}
 try{
  $plan=Get-UpgradePlan $Root $Catalog
  $report.installRoot=$plan.Root;$report.oldVersion=$plan.OldVersion;$report.newVersion=$plan.NewVersion;$report.plannedFiles=$plan.FileCount;$report.plannedBytes=$plan.Bytes;$report.preservedFiles=$plan.Preserved
  Save-UpgradeReport $report $OutFile
  if(-not $PlanOnly -and $plan.FileCount -gt 0){
   $report.probe=Test-RecycleRoundTrip ([IO.Directory]::GetParent($plan.Root).FullName)
   # Recheck the entire plan after the probe, before the first product file changes.
   $again=Get-UpgradePlan $Root $Catalog
   if($again.FileCount -ne $plan.FileCount -or $again.Bytes -ne $plan.Bytes){throw 'Installation changed during preflight; stopped.'}
   foreach($group in $plan.Groups){
    foreach($candidate in $plan.Candidates | Where-Object {$_.full -eq $group.full -or $_.full.StartsWith($group.full+'\',[StringComparison]::OrdinalIgnoreCase)}){
     if(-not(Test-Entry $candidate.full $candidate)){throw 'A product file changed after preflight; stopped.'}
    }
    $record=Move-VerifiedProductToRecycle $plan.Root $group.full
    $report.recycled+=@($record);Save-UpgradeReport $report $OutFile
   }
   foreach($candidate in $plan.Candidates){if(Test-Path -LiteralPath $candidate.full){throw 'Old product files remain; stopped.'}}
  }
  $report.ok=$true;Save-UpgradeReport $report $OutFile;return $report
 }catch{$report.error=$_.Exception.Message;Save-UpgradeReport $report $OutFile;throw}
}
if($Mode -eq 'Library'){return}
try{
 if($Mode -eq 'SelfTest'){$result=Test-RecycleRoundTrip $InstallRoot;Save-UpgradeReport $result $ReportPath}
 else{$null=Invoke-UpgradeCleanup $InstallRoot $CatalogPath $ReportPath -PlanOnly:($Mode -eq 'Plan')}
 exit 0
}catch{Write-Error $_ -ErrorAction Continue;exit 1}
