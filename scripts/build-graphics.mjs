import {build} from 'esbuild';import fs from 'node:fs';
fs.mkdirSync('pwa/vendor',{recursive:true});
await build({entryPoints:['scripts/graphics-entry.js'],outfile:'pwa/vendor/three-engine.js',bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'linked'});
fs.copyFileSync('node_modules/three/LICENSE','pwa/vendor/THREE-LICENSE.txt');
console.log('Built local Three.js graphics bundle');
