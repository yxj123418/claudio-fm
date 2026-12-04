import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
export const manifestName = '.claudio-install-manifest.json';
export const digest = content => crypto.createHash('sha256').update(content).digest('hex');
export function createInstallationManifest(root, version) {
 if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid manifest version');
 root=path.resolve(root);
 const files=[];
 const visit=(dir,relative='')=>{
  for(const name of fs.readdirSync(dir).sort()){
   if(!relative && name===manifestName)continue;
   const file=path.join(dir,name), rel=relative?relative+'/'+name:name, stat=fs.lstatSync(file);
   if(stat.isSymbolicLink())throw new Error('Links are not installable: '+rel);
   if(/(^|\/)(?:\.env(?:\..*)?|user|db|\.git|\.repair)(\/|$)/i.test(rel))throw new Error('Private or development content in payload: '+rel);
   if(stat.isDirectory())visit(file,rel);
   else if(stat.isFile())files.push({path:rel,size:stat.size,sha256:digest(fs.readFileSync(file))});
   else throw new Error('Unsupported payload entry: '+rel);
  }
 };
 visit(root);
 if(!files.some(f=>f.path==='Claudio.exe')||!files.some(f=>f.path==='resources/app.asar'))throw new Error('Not a complete Claudio payload');
 return {schemaVersion:1,product:'com.claudio.radio',version,files};
}
export function manifestText(manifest){return JSON.stringify(manifest,null,2)+'\n';}
export function prepareInstallationCatalog({payloadDir,version,historyDir,catalogPath}){
 const current=createInstallationManifest(payloadDir,version), text=manifestText(current);
 fs.mkdirSync(historyDir,{recursive:true});
 const historyPath=path.join(historyDir,version+'.json');
 if(fs.existsSync(historyPath)&&fs.readFileSync(historyPath,'utf8')!==text)throw new Error('Version already has a different payload; increment version before release.');
 if(!fs.existsSync(historyPath))fs.writeFileSync(historyPath,text,{flag:'wx'});
 fs.writeFileSync(path.join(payloadDir,manifestName),text);
 const releases=fs.readdirSync(historyDir).filter(f=>/^\d+\.\d+\.\d+\.json$/.test(f)).sort().map(name=>{
  const raw=fs.readFileSync(path.join(historyDir,name),'utf8'),entry=JSON.parse(raw);
  return {...entry,manifestSha256:digest(raw)};
 });
 const catalog={schemaVersion:1,product:'com.claudio.radio',newVersion:version,releases};
 fs.writeFileSync(catalogPath,JSON.stringify(catalog,null,2)+'\n');
 return {current,catalog};
}

