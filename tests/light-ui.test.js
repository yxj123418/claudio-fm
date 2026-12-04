import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-light-test-'));
process.env.CLAUDIO_DATA_DIR=root;
process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');
process.env.STATE_DB_PATH=path.join(root,'default-state.json');
const {StateStore}=await import('../server/state.js');
const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('旧偏好状态兼容读取，视觉换肤不改动记忆和用户偏好',()=>{
 const file=path.join(root,'legacy.json');
 const memory={tasteNotes:[{text:'保留原有偏好'}],likedTracks:[{id:'kept',title:'已收藏'}]};
 fs.writeFileSync(file,JSON.stringify({prefs:{theme:'dark',volume:.37,quietRadio:true},agent:memory,messages:[{id:'kept-message',text:'保留聊天',role:'user'}]}));
 const store=new StateStore(file);
 assert.deepEqual(store.getPrefs(),{theme:'light',volume:.37,ttsVolume:1,quietRadio:true,playbackPaused:false,autoDj:true,upnpEnabled:false,userPersona:''});
 assert.equal(store.getAgentMemory().tasteNotes[0].text,'保留原有偏好');assert.equal(store.getRecentMessages()[0].id,'kept-message');
 store.updatePrefs({theme:'dark',volume:.42});assert.equal(store.getPrefs().theme,'light');assert.equal(store.getPrefs().volume,.42);
 assert.equal(new StateStore(file).getPrefs().theme,'light');
});
test('收藏当前歌曲持久化且幂等，换歌不会继承上一首的收藏标记',()=>{
 const file=path.join(root,'favorites.json'),store=new StateStore(file),track={id:'ncm:991',title:'歌曲一',artist:'作者'};
 store.setNowPlaying(track);assert.equal(store.getNowPlaying().liked,false);
 store.likeTrack(track);store.likeTrack(track);assert.equal(store.getNowPlaying().liked,true);assert.equal(store.getMemorySummary().likedTracks,1);
 const reloaded=new StateStore(file);assert.equal(reloaded.getNowPlaying().liked,true);
 reloaded.setNowPlaying({id:'ncm:992',title:'歌曲二'});assert.equal(reloaded.getNowPlaying().liked,false);assert.equal(reloaded.getMemorySummary().likedTracks,1);
});

test('新的 HUD 是唯一视觉入口，不加载旧样式或旧应用入口',()=>{
 const html=read('pwa/index.html'),tokens=read('pwa/edge-tokens.css'),runtime=read('pwa/radio-runtime.js');
 assert.match(html,/data-ui="edge-hud"/);assert.match(html,/data-theme="dark"/);assert.match(html,/edge-tokens.css/);assert.match(html,/edge-hud.css/);assert.match(html,/radio-runtime.js/);
 assert.doesNotMatch(html,/href="\/styles.css|href="\/settings.css|src="\/app.js|class="player-card"|id="dj-panel"/);
 assert.match(tokens,/color-scheme: dark/);assert.doesNotMatch(runtime,/renderDotClock|view-player|data-view/);
 assert.equal(JSON.parse(read('pwa/manifest.json')).theme_color,'#0c0d12');assert.match(read('desktop/widget.cjs'),/backgroundColor:'#00000000'/);
});
test('六个独立圆环入口和六张真实功能浮卡，不复制模拟桌面或演示按钮',()=>{
 const html=read('pwa/index.html');
 for(const panel of ['player','volume','chat','visual','queue','settings'])assert.match(html,new RegExp('id="panel-'+panel+'"'));
 assert.equal((html.match(/class="pill-item/g)||[]).length,6);assert.equal((html.match(/id="open-settings"/g)||[]).length,1);
 assert.doesNotMatch(html,/demo-dock|Plastic Love|播放节拍|模拟 DJ|upload.*mp3/);assert.equal((html.match(/<audio/g)||[]).length,1);assert.equal((html.match(/<canvas/g)||[]).length,2);assert.equal((html.match(/id="music-terrain"/g)||[]).length,1);assert.doesNotMatch(html,/idle-wave|idle-ambient/);assert.match(html,/<canvas id="burst-canvas" aria-hidden="true" hidden>/);
});
test('三级 Token 使用参考稿深色磨砂和六色圆环，不混入旧白底覆盖',()=>{
 const tokens=read('pwa/edge-tokens.css'),css=read('pwa/edge-hud.css');for(const key of ['--ink-950','--hud-bg','--hud-border','--green','--amber','--blue','--violet','--slate','--radius-card'])assert.ok(tokens.includes(key));
 assert.match(tokens,/rgba\(12,13,18,.90\)/);assert.match(css,/background:transparent/);assert.match(css,/prefers-reduced-motion:reduce/);assert.match(css,/button:focus-visible/);assert.match(css,/max-width:430px/);
});
test('换肤保留三频音频内核，不引入第二个 AudioContext',()=>{
 for(const [file,hash]of [['pwa/visualizer-core.js','b7206a86384b3bf3fc2b7c31e3e7ae453f81d40731ea44009eab96a529b9ef20'],['pwa/stardust-shaders.js','ac928bc7921b30302a65a7f6b887370dd2249d07e9839d7b66bb46af02c1c386']])assert.equal(crypto.createHash('sha256').update(fs.readFileSync(new URL('../'+file,import.meta.url))).digest('hex'),hash);
 const hud=read('pwa/edge-hud.js');assert.match(hud,/this.visualizer.analyser/);assert.match(hud,/getByteFrequencyData/);assert.doesNotMatch(hud,/new AudioContext|createOscillator|Math.random/);
});
test('独立歌词条跟随真实歌词，支持收起浮卡后继续显示及拖动',()=>{
 const hud=read('pwa/edge-hud.js'),html=read('pwa/index.html');assert.match(html,/id="desk-lyric"/);assert.match(hud,/MutationObserver/);assert.match(hud,/querySelector\('.lyric-current'\)/);assert.match(hud,/setPointerCapture/);assert.match(hud,/localStorage.setItem\('claudio:edge-hud'/);assert.doesNotMatch(hud,/setItem\('claudio:theme'/);
});
test('输入错误、禁用状态和默认折叠配置仍可辨认',()=>{
 const css=read('pwa/edge-hud.css');assert.match(css,/input\[aria-invalid=true\]\{border-color:var\(--danger\)/);assert.match(css,/button:disabled/);assert.match(css,/minmax\(0,1fr\)/);assert.match(css,/overflow-wrap:anywhere/);assert.match(css,/color:var\(--text\)/);
});

test('已移除的待机资源不再由页面或桌面通信桥加载',()=>{
 for(const file of ['pwa/idle-ambient.js','pwa/idle-ambient.css','pwa/optical-wave-shaders.js','desktop/idle-ambient-smoke.cjs','tests/idle-ambient.test.js'])assert.equal(fs.existsSync(new URL('../'+file,import.meta.url)),false,file);
 for(const file of ['pwa/index.html','pwa/edge-hud.js','desktop/widget.cjs','desktop/preload.cjs','desktop/smoke.cjs','scripts/test-desktop.mjs'])assert.doesNotMatch(read(file),/idle-ambient|optical-wave|IdleMenuController|IdleAmbientView|setAmbient|widget:ambient|ambientBounds/);
 const html=read('pwa/index.html');assert.match(html,/stage-visual\.css/);assert.match(html,/id="music-terrain"/);assert.match(html,/id="hud-clock"/);assert.match(html,/id="lyrics"/);
});
