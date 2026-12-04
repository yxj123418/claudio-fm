import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import os from 'node:os';
import {buildInstaller} from './build-installer.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const root=path.resolve(import.meta.dirname,'..');
const build=path.resolve(process.env.CLAUDIO_BUILD_DIR||path.join(root,'desktop-build'));
const release=path.resolve(process.env.CLAUDIO_RELEASE_DIR||path.join(os.homedir(),'Downloads'));
const run=(command,args)=>new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd:root,stdio:'inherit',windowsHide:true});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(new Error('构建步骤退出：'+code)))});
// Re-test an unchanged build without re-compressing it; all integrity checks below still run.
if(!process.argv.includes('--verify-existing'))await run(process.execPath,[require.resolve('electron-builder/out/cli/cli.js'),'--win','--x64','--dir','--config.directories.output='+build]);
const asar=require('@electron/asar');
const archive=path.join(build,'win-unpacked','resources','app.asar');
const readPacked=name=>asar.extractFile(archive,path.normalize(name));
const entries=asar.listPackage(archive).map(name=>name.replaceAll('\\','/').replace(/^\//,''));
const forbidden=entries.filter(name=>name.split('/').some(part=>part==='.env'||(part.startsWith('.env.')&&!part.endsWith('.example')&&!part.endsWith('.sample'))||part==='.git')||/^(?:db|user|music|cache|tests|scripts|desktop-release|desktop-build)\//.test(name)||name.endsWith('history.jsonl'));
if(forbidden.length)throw new Error('发布包出现私有或开发数据：'+forbidden.join(', '));
for(const relative of entries.filter(name=>!name.startsWith('node_modules/')&&name!=='package.json')){
 const file=path.join(root,relative);if(fs.existsSync(file)&&fs.statSync(file).isFile()&&!readPacked(relative).equals(fs.readFileSync(file)))throw new Error('源码与发布包不一致：'+relative);
}
if(entries.includes('server/adapters/audius.js'))throw new Error('发布包包含已停用的音源适配器');
for(const name of ['registry','music','player','queue','profile','env','index','agent-music','agent-playback','session'])if(!entries.includes('server/tools/'+name+'.js'))throw new Error('发布包缺少工具层：'+name);
for(const name of ['agent','agent-budget','speech-audit','session-focus','music-diversity','music-fallback','radio-continuation','music-style','music-flow','queue-intent'])if(!entries.includes('server/'+name+'.js'))throw new Error('发布包缺少播放冷却与续播模块：'+name);
for(const name of ['desktop/widget.cjs','desktop/lyrics-preload.cjs','pwa/desktop-lyrics-settings.html','pwa/desktop-lyrics-settings.js','pwa/desktop-lyrics-settings.css','pwa/lyric-style.js'])if(!entries.includes(name))throw new Error('发布包缺少歌词模块设置：'+name);
if(!entries.includes('pwa/queue-panel.js'))throw new Error('发布包缺少队列管理界面');
if(!entries.includes('pwa/queue-refill.js')||!entries.includes('REACT-REFACTOR.md'))throw new Error('发布包缺少统一Agent续播模块或架构说明');
if(!entries.includes('pwa/player-events.js'))throw new Error('发布包缺少统一播放事件协议');
const retiredMusicRefs=entries.filter(name=>/^(?:server|pwa)\/.*\.(?:js|html)$/.test(name)&&/itunes\.apple\.com|searchItunesTracks/.test(readPacked(name).toString('utf8')));
if(retiredMusicRefs.length)throw new Error('发布包仍含已移除的音源接口：'+retiredMusicRefs.join(', '));
const retiredIdleFiles=entries.filter(name=>/(?:^|\/)(?:idle-ambient(?:-smoke)?|optical-wave-shaders)\.(?:js|css|cjs)$/.test(name));
const retiredIdleRefs=entries.filter(name=>/^(?:pwa|desktop)\/.*\.(?:js|cjs|html)$/.test(name)&&/idle-ambient|optical-wave-shaders|IdleMenuController|IdleAmbientView|widget:ambient|setAmbient/.test(readPacked(name).toString('utf8')));
if(retiredIdleFiles.length||retiredIdleRefs.length)throw new Error('发布包仍含已删除的入口待机模式：'+[...retiredIdleFiles,...retiredIdleRefs].join(', '));
const packaged=JSON.parse(readPacked('package.json'));
if(packaged.version!==JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version)throw new Error('发布包版本与源码不一致');
const ncm=JSON.parse(readPacked('node_modules/@neteasecloudmusicapienhanced/api/package.json'));
if(!ncm.version)throw new Error('内置网易云组件缺失');
const exe=path.join(build,'win-unpacked','Claudio.exe');if(!fs.existsSync(exe))throw new Error('安装程序的应用载荷未生成');
// Test the exact payload before wrapping it in the sole installer delivery.
const archiveSha=crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
process.env.CLAUDIO_EXPECTED_ASAR_SHA256=archiveSha;
const previousSuite=process.env.CLAUDIO_QA_SUITE;
const verifiedSuites=['compact','immersive','latency','speech-recovery','music-flow','lyrics-settings','queue-controls'];
try{for(const suite of verifiedSuites){process.env.CLAUDIO_QA_SUITE=suite;process.env.CLAUDIO_TEST_HIDDEN='1';await run(process.execPath,[path.join(root,'scripts','test-desktop.mjs'),exe]);}}
finally{if(previousSuite===undefined)delete process.env.CLAUDIO_QA_SUITE;else process.env.CLAUDIO_QA_SUITE=previousSuite;}
const target=await buildInstaller({version:packaged.version,payloadDir:path.join(build,'win-unpacked'),outputDir:release,icon:path.join(root,'desktop/assets/claudio.ico'),buildDir:build});
const sha=crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
const guide=[
 'Claudio '+packaged.version+' · Windows x64 桌面悬浮插件',
 '',
 '发送给用户：只需要发送 Claudio-'+packaged.version+'-Setup.exe 安装程序；不需要 Node.js、npm 或自行安装网易云 API。',
 '首次启动可能稍等片刻；正式使用不需要管理员权限。保持同一用户时重复启动只会唤回已有插件。',
 '升级：先在系统托盘右键退出旧版，再运行新版安装程序。默认按已知版本清单验证并回收旧程序文件，再安装新版；密钥、歌单、聊天和用户数据保留。未知或修改过的文件不猜删，遇到占用、权限或回收失败停止安装，不强杀应用。旧程序文件进入回收站，回收不等于释放磁盘空间；不清空下载目录的旧安装器。',
 '诊断：安装目录 support 中提供 Run-Claudio-Diagnostics.cmd，无需另装 Node。可检查真实安装版本、全新缓存下的公开歌曲与网络；AI 工具调用测试需要用户确认，可能产生少量 API 费用。不会导出密钥、Cookie 或聊天记录。',
 '首次认识：第一次保存 AI 密钥后 DJ 会主动问候，2—4 轮聊天自动整理个人档案，按本地时区与偏好生成首份歌单并自动开播。可说先这样收口或先跳过退出；设置 → 人格与音乐偏好可查看摘要和重新建档。旧档案与歌单先备份，不修改自定义人格、记忆或历史。浏览器阻止自动播放时，点击“点击开始播放”。',
 '设置：AI 和在线语音服务需要接收方自己的账号/API Key；网易云扫码用于接收方自己的账号。未配置时不会自动使用发送方的服务凭据。',
 '在线人声：Fish API 默认直连；网络不可达时可在电台人声填写自己的 HTTP/HTTPS 代理。仅该服务使用此设置，不修改系统代理。保存并试听始终真实联网验证，不用缓存或本机朗读冒充；本机声音回退默认关闭，需主动勾选。',
 '数据：自动保存在当前 Windows 用户的应用数据目录；不写入发送者的开发目录。聊天、相册、记忆和登录信息不会随此 EXE 发送。',
 '退出：托盘图标右键 → 退出 Claudio；窗口关闭/隐藏按钮只是收起插件。',
 '入口待机模式已移除：关闭功能浮卡后保持轻量悬浮菜单，不再空闲三秒自动切换声波；四边吸附、悬停面板、独立歌词、相册和3D沉浸式保持不变。',
 '面板操作：悬停六个圆环入口即展开对应面板，移到其他入口直接切换；移入面板保持打开，移出入口和面板区域自动收起。四边吸附均有效，入口与面板间留有防闪退过渡区；点击/Enter仍可用，Esc可关闭，悬停不抢键盘焦点。',
 '聊天保持：点击或键盘进入对话输入框后，鼠标移出、窗口失焦、发送及收到回复都保持展开；悬停其他入口不切走聊天。点击关闭、Esc 或主动点击其他入口才退出。未进入输入框时仍按原规则悬停展开、移出收起。',
 '鼠标反馈：胶囊外壳保持静止，鼠标接近或划过空白不触发整条弹跳；仅真正触碰圆环会弹出对应颜色的星尘与细光圈；四边吸附都有效，不改变菜单位置。键盘聚焦不误触发，系统减少动态效果时关闭；无交互时不持续绘制。',
 '快捷音量：悬停或点击悬浮栏音量图标打开滑块、加减及静音；图标支持滚轮。Ctrl+Alt+↑/↓ 每次调节5%，Ctrl+Alt+M 静音/恢复，托盘后台可用。只调节本插件音乐和播报，不改系统音量；被其他程序占用的快捷键会提示，不抢占。',
 '播报音量：音量卡新增独立 TTS 滑块（0—300%），默认100%保持原音量。小音色可先试150%—200%，支持恢复原音量并自动保存；电台人声设置可直达。只放大播报不放大音乐，过高峰值会压缩；总静音仍关闭两路声音，取消静音保留播报增益。',
 '低延迟语音：普通聊天逐字显示、首句提前开口，找歌解析在后台执行；MP3 分块播放不等待整段下载。换风格时新歌核实后立即替换队列并切播，不等播报结束；新的用户消息会中断旧播报，避免排队越等越久。',
 '换风格：支持“我想听激情一点的”“来点带劲的”等口语，先检索并执行，再基于真实结果流式播报；空结果可由统一 Agent 换检索词或接口重试，失败明确提示，保留当前音乐。候选全被冷却过滤时逐级放宽推荐限制作为保底，不放开明确雷区与非法音频。',
 '连续电台：自动推荐避开最近50首已播曲，对最近6首及当天高频歌手施加冷却；每批每位歌手最多一首。队列末尾自动续入新曲，查不到新歌会提示，不回放旧歌单。明确点名的点歌允许主动重听。',
 '歌手歌单：支持直接说“换周杰伦的歌单，选几首适合今晚的夜”。统一 ReAct Agent 理解请求并自主检索，候选核实后才编排入队；自然语言选歌需配置 AI。同歌手内补足，不使用无关推荐；连续请求避开近期和队列重复。',
 '电台介绍：点歌和自动接歌会基于对应歌词、版本及专辑资料准备简短摘要与欣赏角度；资料不足不编造故事。沿用你设置的用户人格，安静模式不主动播报。',
 '播放队列：上方可按歌名、歌手、时长排序或倒序；每首右侧可上移、下移、移除。清空待播需确认，不打断当前音乐，重新点歌后恢复自动续播。也可直接对 Agent 说“清空队列”“删除队列第2首”“把队列第3首移到第1首”“队列按歌手排序”。',
 '桌面歌词设置：点击歌词条的「设置」，直接在歌词模块内自定义纯色/渐变、字号、描边、阴影、自适应、方向和背景；即时生效、自动保存，与总设置双向同步。完成、× 或 Esc 只关闭设置，不打断音乐。',
 '桌面歌词：点击 × 单独关闭，不暂停音乐。播放卡底部“显示桌面歌词”或托盘 → 桌面歌词 → 显示桌面歌词可重新打开；播放卡、歌词条和托盘均可切换横向/竖向。支持真实竖排、长句自适应与拖动拉伸，手动拉伸时两行歌词实时等比缩放，不拉扁字形；长句自动扩窗不改变字号。两种方向分别记住大小、位置和缩放，双击右下角恢复默认，隐藏状态会保存。',
 '沉浸模式：铺满当前显示器（含任务栏区域）；按 Esc 或点击右上角退出按钮，恢复悬浮卡片和原吸附位置。',
 '滚动：界面不显示竖向滚动条，使用滚轮、触控板或键盘滚动；播放进度条和音量调节不变。',
 '对话：每条消息旁可删除，右上角可清空对话；会移除聊天记录，但不会删除长期记忆、音乐偏好和收藏。缓存清理仍保留聊天。',
 '联网：在线音乐、AI 和在线语音功能需要网络及相应服务权限；不绕过付费音乐限制。',
 '本包未进行代码签名，Windows 或企业安全策略可能提示未知发布者；请遵守接收方设备策略。',
 '',
 '统一 Agent：主题探索、歌词溯源与模糊纠偏使用全部原生工具；只读探索不切歌，候选暂存5分钟，确认播放后直接接入待播。',
 '版本：'+packaged.version,
 '内置网易云 API：'+ncm.version,
 'SHA256：'+sha,
 ].join('\n');
fs.writeFileSync(path.join(build,'使用说明.txt'),guide,'utf8');
fs.writeFileSync(path.join(build,'release-verification.json'),JSON.stringify({version:packaged.version,netease:ncm.version,sha256:sha,archiveSha256:archiveSha,entries:entries.length,payloadTestPassed:true,installerBuilt:true,verifiedSuites,latencyTestPassed:true,compactTestPassed:true,speechRecoveryTestPassed:true,musicFlowTestPassed:true,lyricsSettingsTestPassed:true,privateFiles:forbidden},null,2));
console.log('唯一交付文件：'+target+'\nSHA256：'+sha);
