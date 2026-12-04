using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;

namespace ClaudioUpgrade {
 public sealed class Entry { public string path; public long size; public string sha256; }
 public sealed class Manifest { public int schemaVersion; public string product; public string version; public string manifestSha256; public Entry[] files; }
 public sealed class Catalog { public int schemaVersion; public string product; public string newVersion; public Manifest[] releases; }
 public sealed class Candidate { public string relative; public string full; public long size; public string hash; }
 public sealed class Group { public string full; public int files; public long bytes; }
 public sealed class Plan { public string root; public string oldVersion; public string newVersion; public List<Candidate> candidates=new List<Candidate>(); public List<Group> groups=new List<Group>(); public string[] preserved; }
 public sealed class Stamp { public int files; public long bytes; public string digest; }
 public sealed class Recycled { public string Original; public string Index; public string Payload; public int Files; public long Bytes; public string Digest; public bool Verified; }
 public sealed class Probe { public bool Passed; public string Path; public int Files; public bool Restored; }
 public sealed class Report { public int schemaVersion=1; public bool ok; public string mode; public string installRoot; public string oldVersion; public string newVersion; public int plannedFiles; public long plannedBytes; public string[] preservedFiles; public List<Recycled> recycled=new List<Recycled>(); public Probe probe; public string error; }
 public sealed class Tree { public List<string> files=new List<string>(); public List<string> dirs=new List<string>(); }
 public static class Program {
  static readonly StringComparison IC=StringComparison.OrdinalIgnoreCase;
  static readonly JavaScriptSerializer Json=new JavaScriptSerializer { MaxJsonLength=32*1024*1024,RecursionLimit=100 };
  static bool Eq(string a,string b){return String.Equals(a,b,IC);}
  static bool Under(string child,string parent){return child.StartsWith(parent.TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar,IC);}
  static string NoRedirect(string path){
   string full=Path.GetFullPath(path),cur=full;
   while(!String.IsNullOrEmpty(cur)){
    if(File.Exists(cur)||Directory.Exists(cur))if((File.GetAttributes(cur)&FileAttributes.ReparsePoint)!=0)throw new IOException("Link or junction is not allowed: "+cur);
    DirectoryInfo parent=Directory.GetParent(cur);cur=parent==null?null:parent.FullName;
   }
   return full;
  }
  static string Root(string value){
   if(!Path.IsPathRooted(value))throw new IOException("Installation path must be absolute.");
   string root=NoRedirect(value).TrimEnd(Path.DirectorySeparatorChar);
   if(root.Length<4||root.StartsWith("\\\\")||root.Split('\\').Any(p=>Eq(p,"Windows")||Eq(p,"$Recycle.Bin")))throw new IOException("Unsafe installation root.");
   foreach(string key in new[]{"USERPROFILE","APPDATA","LOCALAPPDATA","ProgramFiles","ProgramFiles(x86)"}){
    string shared=Environment.GetEnvironmentVariable(key);if(!String.IsNullOrEmpty(shared)&&Eq(root,shared.TrimEnd('\\')))throw new IOException("Shared system/user directories are protected.");
   }
   string roaming=Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
   if(!String.IsNullOrEmpty(roaming)&&Under(root,roaming))throw new IOException("Roaming user data is protected.");
   return root;
  }
  static string ProductPath(string root,string rel){
   if(String.IsNullOrEmpty(rel)||rel.StartsWith("/")||rel.EndsWith("/")||rel.Contains("//")||rel.Contains('\\')||rel.Contains(':')||rel.Any(c=>c<32))throw new IOException("Unsafe manifest entry.");
   foreach(string part in rel.Split('/'))if(part=="."||part==".."||Eq(part,".git")||Eq(part,".repair")||Eq(part,"user")||Eq(part,"db")||Eq(part,".env")||part.StartsWith(".env.",IC))throw new IOException("Protected manifest entry.");
   string full=NoRedirect(Path.Combine(root,rel.Replace('/',Path.DirectorySeparatorChar)));
   if(!Under(full,root))throw new IOException("Manifest escapes installation root.");return full;
  }
  static Tree Inventory(string root){
   var tree=new Tree();if(!Directory.Exists(root))return tree;var pending=new Stack<string>();pending.Push(root);
   while(pending.Count>0){string dir=pending.Pop();NoRedirect(dir);foreach(string entry in Directory.EnumerateFileSystemEntries(dir)){
    NoRedirect(entry);if(Directory.Exists(entry)){tree.dirs.Add(entry);pending.Push(entry);}else tree.files.Add(entry);
   }}return tree;
  }
  static string Hash(string file){using(var sha=SHA256.Create())using(var stream=File.Open(file,FileMode.Open,FileAccess.Read,FileShare.Read))return Hex(sha.ComputeHash(stream));}
  static string Hex(byte[] value){return BitConverter.ToString(value).Replace("-","").ToLowerInvariant();}
  static bool Matches(string full,long size,string hash){return File.Exists(full)&&new FileInfo(full).Length==size&&Eq(Hash(full),hash);}
  static bool DigestValid(string value){return value!=null&&value.Length==64&&value.All(c=>Uri.IsHexDigit(c));}
  static Plan MakePlan(string rawRoot,string catalogFile){
   string root=Root(rawRoot);NoRedirect(catalogFile);Catalog catalog=Json.Deserialize<Catalog>(File.ReadAllText(catalogFile));
   if(catalog.schemaVersion!=1||catalog.product!="com.claudio.radio"||catalog.releases==null)throw new IOException("Invalid upgrade catalog.");
   foreach(Manifest release in catalog.releases){
    if(release.schemaVersion!=1||release.product!="com.claudio.radio"||release.files==null||!DigestValid(release.manifestSha256))throw new IOException("Invalid trusted manifest.");
    var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(Entry e in release.files){ProductPath(root,e.path);if(!seen.Add(e.path)||e.size<0||!DigestValid(e.sha256))throw new IOException("Invalid or duplicate manifest file.");}
   }
   Manifest next=catalog.releases.Single(r=>r.version==catalog.newVersion),old=null;Tree tree=Inventory(root);
   string manifestFile=Path.Combine(root,".claudio-install-manifest.json"),asar=Path.Combine(root,"resources","app.asar");
   if(File.Exists(manifestFile)){
    string hash=Hash(manifestFile);var matches=catalog.releases.Where(r=>Eq(r.manifestSha256,hash)).ToArray();
    if(matches.Length!=1)throw new IOException("Unknown or modified installation manifest. No files changed.");old=matches[0];
   }else if(File.Exists(asar)){
    string hash=Hash(asar);var matches=catalog.releases.Where(r=>r.files.Any(e=>e.path=="resources/app.asar"&&Eq(e.sha256,hash))).ToArray();
    if(matches.Length!=1)throw new IOException("Old application build is not recognized. No files changed.");old=matches[0];
   }
   var plan=new Plan{root=root,oldVersion=old==null?null:old.version,newVersion=next.version};var known=new Dictionary<string,Candidate>(StringComparer.OrdinalIgnoreCase);
   if(old!=null){
    foreach(Entry e in old.files){string full=ProductPath(root,e.path);if(File.Exists(full)||Directory.Exists(full)){
     if(!Matches(full,e.size,e.sha256))throw new IOException("Modified old program file: "+e.path+". No files changed.");
     var c=new Candidate{full=full,relative=e.path,size=e.size,hash=e.sha256};plan.candidates.Add(c);known.Add(full,c);
    }}
    if(File.Exists(manifestFile)){var c=new Candidate{full=manifestFile,relative=".claudio-install-manifest.json",size=new FileInfo(manifestFile).Length,hash=old.manifestSha256};plan.candidates.Add(c);known.Add(manifestFile,c);}
   }
   foreach(Entry e in next.files){string full=ProductPath(root,e.path);if((File.Exists(full)||Directory.Exists(full))&&!known.ContainsKey(full))throw new IOException("New installation would overwrite an unowned file: "+e.path+". No files changed.");}
   foreach(Candidate c in plan.candidates)using(var handle=File.Open(c.full,FileMode.Open,FileAccess.Read,FileShare.None)){}
   var grouped=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   foreach(string dir in tree.dirs.Where(d=>Eq(Directory.GetParent(d).FullName,root))){
    string[] inside=tree.files.Where(f=>Under(f,dir)).ToArray();var knownDirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(string file in inside.Where(f=>known.ContainsKey(f))){DirectoryInfo p=Directory.GetParent(file);while(p!=null&&Under(p.FullName,dir)){knownDirs.Add(p.FullName);p=p.Parent;}}
    bool foreignDir=tree.dirs.Any(d=>Under(d,dir)&&!knownDirs.Contains(d));
    if(inside.Length>0&&inside.All(known.ContainsKey)&&!foreignDir){plan.groups.Add(new Group{full=dir,files=inside.Length,bytes=inside.Sum(f=>new FileInfo(f).Length)});foreach(string f in inside)grouped.Add(f);}
   }
   foreach(Candidate c in plan.candidates)if(!grouped.Contains(c.full))plan.groups.Add(new Group{full=c.full,files=1,bytes=c.size});
   plan.preserved=tree.files.Where(f=>!known.ContainsKey(f)).Select(f=>f.Substring(root.Length+1)).ToArray();return plan;
  }
  static Stamp Fingerprint(string root){
   NoRedirect(root);bool directory=Directory.Exists(root);var tree=directory?Inventory(root):new Tree();if(!directory)tree.files.Add(root);
   var lines=new List<string>();long bytes=0;
   foreach(string dir in tree.dirs)lines.Add("D|"+dir.Substring(root.Length+1));
   foreach(string file in tree.files){long n=new FileInfo(file).Length;bytes+=n;lines.Add("F|"+(directory?file.Substring(root.Length+1):".")+"|"+n+"|"+Hash(file));}
   lines.Sort(StringComparer.Ordinal);using(var sha=SHA256.Create())return new Stamp{files=tree.files.Count,bytes=bytes,digest=Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(String.Join("\n",lines))))};
  }
  static string RecycleRoot(string file){return Path.Combine(Path.GetPathRoot(file),"$Recycle.Bin",WindowsIdentity.GetCurrent().User.Value);}
  static Recycled ReadRecord(string index){
   NoRedirect(index);byte[] b;
   // Explorer can still be finalizing the new recycle index. Read compatibly;
   // a transient sharing conflict retries only verification, never deletion.
   try{using(var input=new FileStream(index,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))using(var output=new MemoryStream()){input.CopyTo(output);b=output.ToArray();}}
   catch(IOException e){int code=e.HResult&0xffff;if(code==32||code==33)return null;throw;}
   if(b.Length<28)return null;long version=BitConverter.ToInt64(b,0);string original;
   if(version==2){int length=BitConverter.ToInt32(b,24);if(length<1)return null;original=Encoding.Unicode.GetString(b,28,Math.Min(length*2,b.Length-28)).TrimEnd('\0');}
   else if(version==1)original=Encoding.Unicode.GetString(b,24,b.Length-24).TrimEnd('\0');else return null;
   return new Recycled{Original=original,Index=index,Payload=Path.Combine(Path.GetDirectoryName(index),"$R"+Path.GetFileName(index).Substring(2))};
  }
  static object ShellItem(string payload){
   dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));dynamic folder=shell.NameSpace(10);
   foreach(dynamic item in folder.Items())if(Eq((string)item.Path,payload))return item;return null;
  }
  static Recycled Recycle(string approvedRoot,string target){
   string root=Root(approvedRoot);target=NoRedirect(target);if(!Under(target,root))throw new IOException("Recycle target is outside approved root.");
   Stamp before=Fingerprint(target);string bin=RecycleRoot(target);var prior=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   if(Directory.Exists(bin)){NoRedirect(bin);foreach(string f in Directory.EnumerateFiles(bin,"$I*"))prior.Add(f);}
   RecycleApi.Recycle(target);Recycled found=null;
   for(int i=0;i<40&&found==null;i++){
    if(Directory.Exists(bin))foreach(string f in Directory.EnumerateFiles(bin,"$I*"))if(!prior.Contains(f)){Recycled record=ReadRecord(f);if(record!=null&&Eq(record.Original,target)){found=record;break;}}
    if(found==null)Thread.Sleep(100);
   }
   if(found==null||File.Exists(target)||Directory.Exists(target)||(!File.Exists(found.Payload)&&!Directory.Exists(found.Payload)))throw new IOException("Recycle verification failed; installation stopped.");
   Stamp after=Fingerprint(found.Payload);if(after.digest!=before.digest||ShellItem(found.Payload)==null)throw new IOException("Recycled content could not be verified; stopped.");
   found.Files=before.files;found.Bytes=before.bytes;found.Digest=before.digest;found.Verified=true;return found;
  }
  static void RestoreProbe(Recycled record){
   if(File.Exists(record.Original)||Directory.Exists(record.Original))throw new IOException("Probe restoration would overwrite a file.");
   dynamic item=ShellItem(record.Payload);if(item==null)throw new IOException("Recycle probe missing.");item.InvokeVerb("undelete");
   bool restored=false;for(int i=0;i<80;i++){
    if((File.Exists(record.Original)||Directory.Exists(record.Original))&&!File.Exists(record.Payload)&&!Directory.Exists(record.Payload)&&ShellItem(record.Payload)==null){restored=true;break;}Thread.Sleep(100);
   }
   if(!restored||Fingerprint(record.Original).digest!=record.Digest)throw new IOException("Recycle/restore probe failed. No product files will be touched.");
  }
  static Probe SelfTest(string rawParent){
   string parent=Root(rawParent);string root=Path.Combine(parent,".claudio-recycle-probe-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
   string file=Path.Combine(root,"sample.txt"),nested=Path.Combine(root,"nested");File.WriteAllText(file,"Claudio disposable recycle probe");Directory.CreateDirectory(Path.Combine(nested,"child"));File.WriteAllText(Path.Combine(nested,"child","sample.txt"),"Claudio nested probe");
   foreach(string target in new[]{file,nested})RestoreProbe(Recycle(root,target));return new Probe{Passed=true,Path=root,Files=2,Restored=true};
  }
  static void Save(Report report,string filename){
   string file=NoRedirect(filename),parent=NoRedirect(Path.GetDirectoryName(file));Directory.CreateDirectory(parent);File.WriteAllText(file,Json.Serialize(report),new UTF8Encoding(false));
  }
  [STAThread]public static int Main(string[] args){
   var options=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);for(int i=0;i+1<args.Length;i+=2)options.Add(args[i],args[i+1]);
   string mode=options.ContainsKey("--mode")?options["--mode"]:"plan";
   var report=new Report{mode=mode,installRoot=options.ContainsKey("--root")?options["--root"]:null};
   string output=options.ContainsKey("--report")?options["--report"]:null;
   try{
    if(output==null||report.installRoot==null)throw new IOException("Missing required root/report arguments.");
    if(mode=="selftest"){report.probe=SelfTest(report.installRoot);report.ok=true;Save(report,output);return 0;}
    if(mode!="plan"&&mode!="apply")throw new IOException("Unknown upgrade mode.");
    Plan plan=MakePlan(report.installRoot,options["--catalog"]);report.installRoot=plan.root;report.oldVersion=plan.oldVersion;report.newVersion=plan.newVersion;report.plannedFiles=plan.candidates.Count;report.plannedBytes=plan.candidates.Sum(c=>c.size);report.preservedFiles=plan.preserved;Save(report,output);
    if(mode=="apply"&&plan.candidates.Count>0){
     report.probe=SelfTest(Directory.GetParent(plan.root).FullName);
     Plan again=MakePlan(plan.root,options["--catalog"]);
     if(again.candidates.Count!=plan.candidates.Count||again.candidates.Sum(c=>c.size)!=report.plannedBytes)throw new IOException("Installation changed during preflight.");
     foreach(Group group in plan.groups){
      foreach(Candidate c in plan.candidates.Where(c=>Eq(c.full,group.full)||Under(c.full,group.full)))if(!Matches(c.full,c.size,c.hash))throw new IOException("A program file changed after preflight.");
      report.recycled.Add(Recycle(plan.root,group.full));Save(report,output);
     }
     if(plan.candidates.Any(c=>File.Exists(c.full)||Directory.Exists(c.full)))throw new IOException("Old product files remain; stopped.");
    }
    report.ok=true;Save(report,output);return 0;
   }catch(Exception e){report.error=e.Message;try{if(output!=null)Save(report,output);}catch{}return 1;}
  }
 }
 [ComImport,Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]public interface IFileOperation {
  [PreserveSig]int Advise(IntPtr s,out uint c);[PreserveSig]int Unadvise(uint c);[PreserveSig]int SetOperationFlags(uint f);[PreserveSig]int SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)]string m);
  [PreserveSig]int SetProgressDialog(IntPtr d);[PreserveSig]int SetProperties(IntPtr p);[PreserveSig]int SetOwnerWindow(IntPtr w);[PreserveSig]int ApplyPropertiesToItem(IntPtr i);[PreserveSig]int ApplyPropertiesToItems(IntPtr i);
  [PreserveSig]int RenameItem(IntPtr i,[MarshalAs(UnmanagedType.LPWStr)]string n,IntPtr s);[PreserveSig]int RenameItems(IntPtr i,[MarshalAs(UnmanagedType.LPWStr)]string n);[PreserveSig]int MoveItem(IntPtr i,IntPtr d,[MarshalAs(UnmanagedType.LPWStr)]string n,IntPtr s);[PreserveSig]int MoveItems(IntPtr i,IntPtr d);
  [PreserveSig]int CopyItem(IntPtr i,IntPtr d,[MarshalAs(UnmanagedType.LPWStr)]string n,IntPtr s);[PreserveSig]int CopyItems(IntPtr i,IntPtr d);[PreserveSig]int DeleteItem(IntPtr i,IntPtr s);[PreserveSig]int DeleteItems(IntPtr i);
  [PreserveSig]int NewItem(IntPtr d,uint a,[MarshalAs(UnmanagedType.LPWStr)]string n,[MarshalAs(UnmanagedType.LPWStr)]string t,IntPtr s);[PreserveSig]int PerformOperations();[PreserveSig]int GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)]out bool a);
 }
 public static class RecycleApi {
  [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=true)]static extern int SHCreateItemFromParsingName(string p,IntPtr b,ref Guid g,out IntPtr i);
  public static void Recycle(string path){
   var op=(IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));IntPtr item=IntPtr.Zero;
   try{Guid iid=new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item));
    // Recycle-only + error-stop; no junction following, elevation, or irreversible fallback.
    Marshal.ThrowExceptionForHR(op.SetOperationFlags(0x40|0x10|0x4|0x400|0x4000|0x80000|0x100000|0x20000000|0x2000));Marshal.ThrowExceptionForHR(op.DeleteItem(item,IntPtr.Zero));Marshal.ThrowExceptionForHR(op.PerformOperations());bool aborted;Marshal.ThrowExceptionForHR(op.GetAnyOperationsAborted(out aborted));if(aborted)throw new IOException("Windows cancelled recycle operation.");
   }finally{if(item!=IntPtr.Zero)Marshal.Release(item);Marshal.FinalReleaseComObject(op);}
  }
 }
}
