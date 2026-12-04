import fs from 'node:fs';import path from 'node:path';import{spawnSync}from'node:child_process';
const files=[];function walk(dir){for(const f of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,f.name);if(f.isDirectory())walk(p);else if(/\.(?:js|cjs|mjs)$/.test(f.name))files.push(p)}}
for(const dir of ['server','pwa','desktop','scripts','tests'])walk(dir);
for(const file of files){const result=spawnSync(process.execPath,['--check',file],{stdio:'inherit'});if(result.status)process.exit(result.status)}
console.log('Syntax checked '+files.length+' files');
