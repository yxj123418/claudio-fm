import test from 'node:test';import assert from 'node:assert/strict';
import {DEFAULT_LYRIC_STYLE,LYRIC_PRESETS,normalizeLyricStyle,applyLyricStyle} from '../pwa/lyric-style.js';
test('歌词外观默认兼容旧设置，不要求迁移或联网',()=>{for(const value of [undefined,null,[],true,'x'])assert.deepEqual(normalizeLyricStyle(value),DEFAULT_LYRIC_STYLE)});
test('歌词自定义支持纯色、渐变方向、描边、阴影和字号',()=>{const value={mode:'gradient',color:'#AAbbCC',gradientStart:'#12EF34',gradientEnd:'#654321',angle:135,strokeColor:'#102030',strokeWidth:0.75,shadow:false,fontSize:20,autoWidth:false};assert.deepEqual(normalizeLyricStyle(value),{...value,color:'#aabbcc',gradientStart:'#12ef34'})});
test('歌词样式拒绝CSS地址、任意属性与非有限数值',()=>{const style=normalizeLyricStyle({mode:'url(https://invalid.test)',color:'red;display:none',gradientStart:'url(file:///x)',gradientEnd:'#fff',angle:NaN,strokeColor:'var(--x)',strokeWidth:Infinity,fontSize:'999px',shadow:'false',backgroundImage:'url(https://invalid.test)'});assert.deepEqual(style,DEFAULT_LYRIC_STYLE);assert.ok(!('backgroundImage'in style))});
test('描边与字号有边界，避免歌词超出固定悬浮窗',()=>{const high=normalizeLyricStyle({fontSize:200,angle:999,strokeWidth:100}),low=normalizeLyricStyle({fontSize:-1,angle:-1,strokeWidth:-1});assert.equal(high.fontSize,24);assert.equal(high.angle,360);assert.equal(high.strokeWidth,1.5);assert.equal(low.fontSize,12);assert.equal(low.angle,0);assert.equal(low.strokeWidth,0);assert.equal(normalizeLyricStyle({strokeWidth:1.34}).strokeWidth,1.25)});
test('六组预设均为有效自定义配置且不共享可变默认对象',()=>{assert.equal(LYRIC_PRESETS.length,6);assert.equal(new Set(LYRIC_PRESETS.map(p=>p.id)).size,6);for(const preset of LYRIC_PRESETS)assert.deepEqual(normalizeLyricStyle(preset.style),preset.style);assert.ok(Object.isFrozen(DEFAULT_LYRIC_STYLE))});
test('样式渲染只设置受限变量，不替换歌词文字或HTML',()=>{const values={},classes=new Set(),el={textContent:'真实歌词',querySelector:()=>({}),dataset:{},classList:{add:v=>classes.add(v),toggle:(v,on)=>on?classes.add(v):classes.delete(v)},style:{setProperty:(k,v)=>values[k]=v}};applyLyricStyle(el,{mode:'gradient',color:'invalid',strokeWidth:2},{sized:true});assert.equal(el.textContent,'真实歌词');assert.equal(el.dataset.lyricMode,'gradient');assert.equal(values['--lyric-stroke-width'],'1.5px');assert.equal(values['--lyric-color'],'#ffffff');assert.ok(classes.has('lyric-custom-sized'))});


test('桌面缩放使用真实字号，保留用户基础值和细描边，不拉扁字体',()=>{
 const values={},el={textContent:'真实歌词',querySelector:()=>({}),dataset:{},classList:{add(){},toggle(){}},style:{setProperty:(k,v)=>values[k]=v}},style={...DEFAULT_LYRIC_STYLE,fontSize:18,strokeWidth:.5};
 applyLyricStyle(el,style,{sized:true,scale:2});assert.equal(values['--lyric-font-size'],'36px');assert.equal(values['--lyric-stroke-width'],'0.5px');assert.equal(style.fontSize,18);
 applyLyricStyle(el,style,{sized:true,scale:.5});assert.equal(values['--lyric-font-size'],'9px');
 for(const scale of [NaN,Infinity,'2']){applyLyricStyle(el,style,{sized:true,scale});assert.equal(values['--lyric-font-size'],'18px')}
});
