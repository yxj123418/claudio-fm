import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createRequire} from 'node:module';
const {lyricSettingsBounds}=createRequire(import.meta.url)('../desktop/widget.cjs');
for(const area of [{x:0,y:0,width:1920,height:1040},{x:-1920,y:-1080,width:1920,height:1040},{x:0,y:0,width:640,height:480},{x:320,y:-300,width:320,height:240}]){
 test('歌词设置弹层在工作区 '+JSON.stringify(area)+' 内可操作，不覆盖任务栏',()=>{
  for(const point of [{x:area.x,y:area.y},{x:area.x+area.width-100,y:area.y+area.height-76},{x:area.x+area.width/2,y:area.y+area.height/2}]){
   const result=lyricSettingsBounds({...point,width:470,height:76},area);assert.ok(result.x>=area.x+8);assert.ok(result.y>=area.y+8);assert.ok(result.x+result.width<=area.x+area.width-8);assert.ok(result.y+result.height<=area.y+area.height-8);
  }
 });
}
test('歌词设置和总设置共享同一字段契约，不出现未绑定控件',()=>{
 const main=fs.readFileSync(new URL('../pwa/index.html',import.meta.url),'utf8'),local=fs.readFileSync(new URL('../pwa/desktop-lyrics-settings.html',import.meta.url),'utf8');
 const shared=fs.readFileSync(new URL('../pwa/lyric-style.js',import.meta.url),'utf8');
 for(const id of ['lyric-style-presets','lyric-color-mode','lyric-solid-color','lyric-gradient-start','lyric-gradient-end','lyric-gradient-angle','lyric-stroke-color','lyric-stroke-width','lyric-font-size','lyric-shadow','lyric-auto-width','lyric-style-reset']){assert.ok(main.includes('id="'+id+'"'),id);assert.ok(local.includes('id="'+id+'"'),id);assert.ok(shared.includes(id),id);}
 assert.ok(local.includes('aria-labelledby="settings-title"'));
});
