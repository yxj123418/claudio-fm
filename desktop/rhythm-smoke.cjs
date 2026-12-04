const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {nativeImage}=require('electron');
exports.testRhythm=async({js,wait,check,out})=>{
 await wait("document.getElementById('music-terrain').dataset.active==='true'");
 check('无需点击即可把自动播放音乐接入频谱分析',true);
 const result=await js("(async()=>{const audio=document.getElementById('music-audio'),canvas=document.getElementById('music-terrain');const old=audio.getAttribute('src');audio.pause();audio.src='/music/rhythm.wav';await audio.play();return await new Promise(resolve=>{const samples=[],images={};let max={bass:0,mid:0,treble:0};function tick(){const d=canvas.dataset,t=audio.currentTime;const row={t};for(const key of ['bass','mid','high','kick','body','detail','zoom','shakeX','shakeY','jitter','twist'])row[key]=Number(d[key]||0);samples.push(row);if(t>.22&&t<.3&&!images.silence)images.silence=canvas.toDataURL();for(const [name,key,start,end] of [['bass','kick',.72,1.2],['mid','body',1.82,2.3],['treble','detail',2.92,3.4]]){if(t>start&&t<end&&row[key]>max[name]){max[name]=row[key];images[name]=canvas.toDataURL()}}if(t>3.8){audio.pause();audio.src=old;audio.play();resolve({samples,images})}else requestAnimationFrame(tick)}requestAnimationFrame(tick)})})()");
 const peak=(rows,key)=>Math.max(...rows.map(r=>r[key]));
 const low=result.samples.filter(r=>r.t>.7&&r.t<1.3),mid=result.samples.filter(r=>r.t>1.8&&r.t<2.4),high=result.samples.filter(r=>r.t>2.9&&r.t<3.5);
 check('真实低频脉冲驱动放大、粒子喷发与可见回弹',peak(low,'kick')>.3&&peak(low,'zoom')>1.1&&Math.max(...low.map(r=>Math.hypot(r.shakeX,r.shakeY)))>2);
 check('真实中频主要驱动扭转而非假低音震动',peak(mid,'body')>.3&&peak(mid,'twist')>.06&&peak(mid,'mid')>peak(mid,'bass')*2);
 check('真实高频主要驱动细粒抖动与碎闪',peak(high,'detail')>.3&&peak(high,'jitter')>1&&peak(high,'high')>peak(high,'bass')*2);
 const base=nativeImage.createFromDataURL(result.images.silence).toBitmap();const changes={};
 for(const name of ['bass','mid','treble']){assert.ok(result.images[name],name+' peak frame');const image=nativeImage.createFromDataURL(result.images[name]),bitmap=image.toBitmap();let changed=0;for(let i=0;i<base.length;i+=4){if(Math.max(Math.abs(base[i]-bitmap[i]),Math.abs(base[i+1]-bitmap[i+1]),Math.abs(base[i+2]-bitmap[i+2]))>18)changed++}changes[name]=changed/(base.length/4);fs.writeFileSync(path.join(path.dirname(out),'rhythm-'+name+'.png'),image.toPNG())}
 check('三频脉冲确实改变 GPU 像素，不只是更新能量数值',Object.values(changes).every(ratio=>ratio>.025));
 fs.writeFileSync(path.join(path.dirname(out),'rhythm-evidence.json'),JSON.stringify({pixelChangeRatio:changes,samples:result.samples},null,2));
 await wait("document.getElementById('music-audio').currentTime>.2");
};
