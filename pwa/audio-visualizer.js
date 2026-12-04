import {frequencyBands, AudioReactiveMotion} from './visualizer-core.js';
import {createStageParticles, createStageTrails, stageLayout, stageCamera, photoSize, coverUv, lyricStageLayers, renderScale, stageBounds, StagePointerMotion, PARTICLE_COUNT} from './stage-scene.js';
import {PHOTO_VERT, PHOTO_FRAG, TRAIL_VERT, TRAIL_FRAG, PARTICLE_VERT, PARTICLE_FRAG, TEXT_VERT, TEXT_FRAG, GLYPH_VERT, GLYPH_FRAG, INTERACTION_VERT, INTERACTION_FRAG, SPARK_VERT, SPARK_FRAG} from './stage-shaders.js';
import {makeLyricTexture} from './stage-lyric-texture.js';
import {drawStardustScene, TEXTURE_SIZE} from './stardust-scene.js';

// A single original 3D stage for the wall and desktop fullscreen.
// Real music drives beat impulses; local pointer input adds bounded parallax and bursts.
export class MusicVisualizer {
  constructor(audio, canvas, indicator) {
    this.audio=audio; this.canvas=canvas; this.indicator=indicator;
    this.motion=new AudioReactiveMotion();this.pointer=new StagePointerMotion();
    this.pointerHost=canvas.closest('.visual-box')||canvas;
    const point=event=>{const rect=canvas.getBoundingClientRect(),top=this.bounds?.top||0,height=rect.height-top;
      if(!rect.width||height<=0||event.clientY<rect.top+top||event.clientY>rect.bottom||event.clientX<rect.left||event.clientX>rect.right)return null;
      return [(event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top-top)/height*2];};
    const blocked=event=>event.target?.closest?.('button,a,input,select,textarea,[role="button"],.lyrics-plain');
    this.onPointerMove=event=>{if(this.reduced.matches||blocked(event)){this.pointer.leave();return;}const p=point(event);if(p)this.pointer.move(...p);else this.pointer.leave();};
    this.onPointerLeave=()=>this.pointer.leave();
    this.onPointerDown=event=>{if(event.button!==0||this.reduced.matches||blocked(event))return;const p=point(event);if(p){this.pointer.burst(...p);this.dirty=true;}};
    this.onPointerReset=()=>{this.pointer.reset();this.dirty=true;};
    this.pointerHost.addEventListener('pointermove',this.onPointerMove,{passive:true});
    this.pointerHost.addEventListener('pointerleave',this.onPointerLeave,{passive:true});
    this.pointerHost.addEventListener('pointerdown',this.onPointerDown,{passive:true});
    this.pointerHost.addEventListener('pointercancel',this.onPointerReset,{passive:true});
    window.addEventListener('blur',this.onPointerReset);
    this.dynamics=this.motion.update({bass:0,mid:0,treble:0},0,false);
    this.energy={bass:0,mid:0,treble:0};this.phase=0;this.last=0;this.frames=0;this.dirty=true;
    this.programs=[];this.buffers=[];this.shaders=[];this.context=null;this.gl=null;this.destroyed=false;this.lost=false;
    const source=document.createElement('canvas');source.width=source.height=TEXTURE_SIZE;drawStardustScene(source.getContext('2d'));
    this.currentPhoto={source,id:'built-in',size:photoSize(source.width,source.height),texture:null};this.previousPhoto=null;
    this.reduced=matchMedia('(prefers-reduced-motion: reduce)');this.onMotion=()=>{this.dirty=true;};
    this.onLoss=event=>{event.preventDefault();this.lost=true;this.releaseGpu();this.showStatic('显卡暂时中断，照片、音乐和字幕仍可使用');};
    this.onRestore=()=>{this.lost=false;this.initGpu();this.resize();};
    this.onResize=()=>this.resize();
    this.reduced.addEventListener('change',this.onMotion);
    canvas.addEventListener('webglcontextlost',this.onLoss);canvas.addEventListener('webglcontextrestored',this.onRestore);
    window.addEventListener('resize',this.onResize);
    this.onLyricTime=()=>{if(this.glyph)this.dirty=true;};
    this.audio.addEventListener('timeupdate',this.onLyricTime);this.audio.addEventListener('seeked',this.onLyricTime);
    canvas.setAttribute('aria-label','随真实音乐律动的三维粒子舞台与相册轮播');
    Object.assign(canvas.dataset,{renderer:'webgl-depth-stage',particleCount:String(PARTICLE_COUNT),motion:'full',gpuReady:'false'});
    this.lyricsElement=canvas.closest('.hero-stage')?.querySelector('.lyrics');this.textDirty=true;
    this.lyricObserver=new MutationObserver(records=>{if(records.some(record=>record.type!=='attributes'||record.target!==this.lyricsElement||record.attributeName==='data-state'))this.textDirty=true;});
    if(this.lyricsElement)this.lyricObserver.observe(this.lyricsElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','style','data-state','data-lyric-mode']});
    document.fonts?.ready.then(()=>{if(!this.destroyed)this.textDirty=true;});
    this.initGpu();this.observer=new ResizeObserver(this.onResize);this.observer.observe(canvas);if(this.lyricsElement)this.observer.observe(this.lyricsElement);
    const clock=canvas.closest('.hero-stage')?.querySelector('.clock-stage');if(clock)this.observer.observe(clock);
    this.resize();this.onPlay=()=>this.unlock().catch(()=>{});this.audio.addEventListener('play', this.onPlay);if(!audio.paused)this.onPlay();
    this.frameId=requestAnimationFrame(time=>this.frame(time));
  }

  async setPhoto(url,id='built-in') {
    const generation=this.photoGeneration=(this.photoGeneration||0)+1;
    try {
      let image=null;if(url){image=new Image();image.src=url;await image.decode();}
      if(generation!==this.photoGeneration||this.destroyed)return;
      const source=document.createElement('canvas');
      if(image){const scale=Math.min(1,1024/Math.max(image.naturalWidth,image.naturalHeight));source.width=Math.max(1,Math.round(image.naturalWidth*scale));source.height=Math.max(1,Math.round(image.naturalHeight*scale));source.getContext('2d').drawImage(image,0,0,source.width,source.height);}
      else{source.width=source.height=TEXTURE_SIZE;drawStardustScene(source.getContext('2d'));}
      if(this.previousPhoto?.texture&&!this.lost)this.gl?.deleteTexture(this.previousPhoto.texture);
      this.previousPhoto=this.currentPhoto;this.currentPhoto={source,id,size:photoSize(source.width,source.height),texture:null};
      if(this.gl&&!this.lost&&this.canvas.dataset.gpuReady==='true')this.currentPhoto.texture=this.makeTexture(source);
      this.photoStarted=performance.now();this.photoMix=this.reduced.matches?1:0;
      Object.assign(this.canvas.dataset,{photoId:id,photoAspect:String(source.width/source.height),photoError:''});
      if(this.canvas.dataset.gpuReady!=='true')this.showStatic('静态照片背景，音乐与字幕仍可使用');
      this.dirty=true;
    } catch {
      if(generation===this.photoGeneration&&!this.destroyed){await this.setPhoto(null);this.canvas.dataset.photoError='原图不可用，已回退默认场景';}
    }
  }

  compile(vertex,fragment) {
    const gl=this.gl, program=gl.createProgram();this.programs.push(program);
    for(const [type,source]of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
      const shader=gl.createShader(type);this.shaders.push(shader);gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader)||'着色器编译失败');gl.attachShader(program,shader);
    }
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program)||'着色器链接失败');
    const uniforms={};for(const key of ['projection','shake','time','bass','mid','high','kick','dpr','size','alpha','tex','camera','rect','age','progress','texel','colorA','colorB','outline','stroke','angle','plane','roll','layer','cover','pointer','viewport','bursts','burst'])uniforms[key]=gl.getUniformLocation(program,'u_'+key+(key==='bursts'?'[0]':''));
    return {program,uniforms,pos:gl.getAttribLocation(program,'a_pos'),seed:gl.getAttribLocation(program,'a_seed')};
  }

  makeTexture(source){const gl=this.gl, texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);return texture;}
  makeBuffer(data,usage){const gl=this.gl,buffer=gl.createBuffer();this.buffers.push(buffer);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,data,usage||gl.STATIC_DRAW);return buffer;}
  initGpu() {
    this.releaseGpu();
    try {
      const gl=this.canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,preserveDrawingBuffer:false,premultipliedAlpha:true});if(!gl)throw new Error('WebGL 不可用');this.gl=gl;
      this.photoProgram=this.compile(PHOTO_VERT,PHOTO_FRAG);this.trailProgram=this.compile(TRAIL_VERT,TRAIL_FRAG);this.particleProgram=this.compile(PARTICLE_VERT,PARTICLE_FRAG);this.textProgram=this.compile(TEXT_VERT,TEXT_FRAG);this.glyphProgram=this.compile(GLYPH_VERT,GLYPH_FRAG);this.interactionProgram=this.compile(INTERACTION_VERT,INTERACTION_FRAG);this.sparkProgram=this.compile(SPARK_VERT,SPARK_FRAG);
      this.quad=this.makeBuffer(new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]));
      const trails=createStageTrails();this.trailCount=trails.length/4;this.trailBuffer=this.makeBuffer(trails);this.particleBuffer=this.makeBuffer(createStageParticles());this.glyphBuffer=this.makeBuffer(new Float32Array(0),gl.DYNAMIC_DRAW);this.textDirty=true;
      this.currentPhoto.texture=this.makeTexture(this.currentPhoto.source);if(this.previousPhoto)this.previousPhoto.texture=this.makeTexture(this.previousPhoto.source);
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
      this.canvas.style.backgroundImage='none';Object.assign(this.canvas.dataset,{gpuReady:'true',gpuError:''});this.dirty=true;
    } catch(error){this.releaseGpu();this.showStatic('当前设备使用静态相册，音乐与字幕仍可使用');this.canvas.dataset.gpuError=String(error.message).slice(0,200);}
  }
  showStatic(message){this.setGpuLyrics(false);Object.assign(this.canvas.dataset,{gpuReady:'false',moving:'false'});this.canvas.style.backgroundImage=`url(${this.currentPhoto.source.toDataURL()})`;this.canvas.style.backgroundSize=document.body.classList.contains('immersive')?'cover':'contain';this.canvas.style.backgroundRepeat='no-repeat';this.canvas.style.backgroundPosition='center';if(this.indicator)this.indicator.textContent=message;}
  resize() {
    const rect=this.canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
    const clock=this.canvas.closest('.hero-stage')?.querySelector('.clock-stage')?.getBoundingClientRect();const bounds=stageBounds(rect,clock,document.body.classList.contains('immersive'));if(!this.bounds||['width','height','top'].some(key=>bounds[key]!==this.bounds[key]))this.pointer.reset();this.bounds=bounds;
    if(this.canvas.dataset.gpuReady!=='true')this.canvas.style.backgroundSize=document.body.classList.contains('immersive')?'cover':'contain';
    this.dpr=renderScale(rect.width,rect.height,devicePixelRatio||1);
    const width=Math.round(rect.width*this.dpr),height=Math.round(rect.height*this.dpr);if(this.canvas.width!==width)this.canvas.width=width;if(this.canvas.height!==height)this.canvas.height=height;
    this.layout=stageLayout(this.bounds.width,this.bounds.effectHeight);this.textDirty=true;
    Object.assign(this.canvas.dataset,{layout:this.layout.wide?'wide':'portrait',particleCount:String(this.layout.particles),zoneTop:String(this.bounds.top),zoneBottom:String(this.bounds.bottom),renderScale:String(this.dpr),projectionFit:String(Math.min(1,this.bounds.width/this.bounds.effectHeight)*.94)});this.dirty=true;this.draw();
  }
  async unlock() {
    if(this.destroyed)return;
    if(!this.context){const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;this.context=new AC();this.analyser=this.context.createAnalyser();this.analyser.fftSize=2048;this.analyser.smoothingTimeConstant=.12;this.source=this.context.createMediaElementSource(this.audio);this.source.connect(this.analyser);this.analyser.connect(this.context.destination);this.data=new Uint8Array(this.analyser.frequencyBinCount);}
    if(this.context.state==='suspended')await this.context.resume();
  }
  frame(now) {
    if(this.destroyed)return;this.frameId=requestAnimationFrame(time=>this.frame(time));
    if(document.hidden||!this.canvas.getClientRects().length){this.pointer.reset();this.dirty=true;this.last=now;return;}if(now-this.last<1000/30)return;
    const dt=Math.max(.001,Math.min(.1,(now-this.last)/1000));this.last=now;
    const active=!this.audio.paused&&!this.audio.ended&&this.audio.readyState>=2&&this.context?.state==='running'&&!!this.data;
    let raw={bass:0,mid:0,treble:0};if(active){this.analyser.getByteFrequencyData(this.data);raw=frequencyBands(this.data,this.context.sampleRate,this.analyser.fftSize);}
    const previous=this.dynamics,d=this.dynamics=this.motion.update(raw,dt,active&&!this.reduced.matches);
    this.energy={bass:d.bass,mid:d.mid,treble:d.treble};const pointerWasMoving=this.pointer.moving;const pointer=this.pointer.update(dt,this.reduced.matches);if(pointerWasMoving&&!pointer.moving)this.dirty=true;
    const signal=active&&!this.reduced.matches&&Math.max(raw.bass,raw.mid,raw.treble)>.008;
    const changed=['bass','mid','treble','kick','body','detail','shakeX','shakeY'].some(key=>d[key]!==previous[key]);
    const moving=this.canvas.dataset.gpuReady==='true'&&!this.reduced.matches&&(signal||Object.values(this.energy).some(x=>x!==0)||d.kick!==0||d.body!==0||d.detail!==0||d.shakeX!==0||d.shakeY!==0);
    if(signal)this.phase+=dt*(.45+d.bass*.3+d.mid*.5+d.treble*.25+d.kick*.8);
    Object.assign(this.canvas.dataset,{active:String(active),moving:String(moving),energy:String(d.bass+d.mid+d.treble),bass:String(d.bass),mid:String(d.mid),high:String(d.treble),motion:this.reduced.matches?'reduced':'full',kick:String(d.kick),body:String(d.body),detail:String(d.detail),beatCount:String(d.beatCount),zoom:String(d.scale),shakeX:String(d.shakeX),shakeY:String(d.shakeY),jitter:String(d.jitter),twist:String(d.twist),pointerActive:String(pointer.inside),pointerBursts:String(pointer.bursts.length),pointerX:String(pointer.x),pointerY:String(pointer.y)});
    if(this.textDirty){try{this.syncLyric();}catch{this.clearGlyph();this.canvas.dataset.lyricFallback='true';}this.textDirty=false;}
    let transition=!!this.glyph&&now-this.glyph.started<1100;if(this.previousPhoto){this.photoMix=this.reduced.matches?1:Math.min(1,(now-this.photoStarted)/850);transition=true;}
    if(this.indicator&&this.canvas.dataset.gpuReady==='true')this.indicator.textContent=active?'三维舞台 · 相册景深 / 空间歌词 / 律动光轨':'三维舞台静止，等待音乐';
    if(this.dirty||moving||changed||transition||pointer.moving){this.draw();this.dirty=false;}
    if(this.previousPhoto&&this.photoMix>=1){if(this.previousPhoto.texture&&!this.lost)this.gl?.deleteTexture(this.previousPhoto.texture);this.previousPhoto=null;}
  }
  use(info) {
    const gl=this.gl,u=info.uniforms,d=this.reduced.matches?{bass:0,mid:0,treble:0,kick:0,shakeX:0,shakeY:0}:this.dynamics;
    gl.useProgram(info.program);gl.uniform2fv(u.projection,this.layout.projection);gl.uniform2f(u.shake,d.shakeX*.002,d.shakeY*.002);
    const camera=stageCamera(d,this.phase,this.reduced.matches);gl.uniform3f(u.camera,camera.yaw+this.pointer.x*.018,camera.pitch+this.pointer.y*.012,camera.zoom);
    gl.uniform3f(u.pointer,this.pointer.tx,this.pointer.ty,this.pointer.strength);gl.uniform2f(u.viewport,this.bounds.width,this.bounds.effectHeight);gl.uniform4fv(u.bursts,this.pointer.uniforms);
    for(const [key,value]of Object.entries({time:this.phase,bass:d.bass,mid:d.mid,high:d.treble,kick:d.kick,dpr:this.dpr}))gl.uniform1f(u[key],value);
    return u;
  }
  drawPhoto(photo,alpha,backdrop=false) {
    if(!photo?.texture||alpha<=0)return;
    const gl=this.gl,u=this.use(this.photoProgram),pos=this.photoProgram.pos,l=this.layout;
    gl.depthMask(!backdrop);gl.bindBuffer(gl.ARRAY_BUFFER,this.quad);gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,photo.texture);gl.uniform1i(u.tex,0);
    gl.uniform2fv(u.size,backdrop?l.backdropSize:photoSize(photo.source.width,photo.source.height,l.photoExtent));
    gl.uniform2fv(u.cover,backdrop?coverUv(photo.source.width,photo.source.height,l.aspect):[1,1]);
    gl.uniform4fv(u.plane,backdrop?[0,0,l.backdropDepth,.015]:[...l.photoCenter,l.photoDepth,-.14]);
    gl.uniform1f(u.roll,backdrop?-.012:-.025);gl.uniform1f(u.layer,backdrop?0:1);gl.uniform1f(u.alpha,alpha);
    gl.drawArrays(gl.TRIANGLES,0,6);gl.disableVertexAttribArray(pos);gl.depthMask(false);
  }
  setGpuLyrics(enabled) {const host=this.lyricsElement;if(host&&host.classList.contains('stage-gpu-lyrics')!==enabled)host.classList.toggle('stage-gpu-lyrics',enabled);}
  clearGlyph() {
    if(this.glyph?.texture&&!this.lost)this.gl?.deleteTexture(this.glyph.texture);
    this.glyph=null;this.setGpuLyrics(false);
    this.canvas.setAttribute('aria-label','随真实音乐律动的三维粒子舞台与相册轮播');
  }
  syncLyric() {
    const row=this.lyricsElement?.querySelector('.stage-row.lyric-current');
    if(!row?.textContent.trim()||this.lyricsElement.dataset.state!=='synced'||!this.gl||this.lost||this.canvas.dataset.gpuReady!=='true'){
      this.clearGlyph();return;
    }
    // Layout changes regenerate the mask, but do not replay the entrance animation.
    const changed=this.glyph?.text!==row.textContent;
    this.setGpuLyrics(true);
    const raster=makeLyricTexture(row);if(!raster){this.clearGlyph();return;}
    const canvas=this.canvas.getBoundingClientRect(),r=raster.rect;
    if(r.width<1||r.height<1)return;
    const texture=this.makeTexture(raster.source);
    if(this.glyph?.texture)this.gl.deleteTexture(this.glyph.texture);
    const rect=[((r.left+r.width/2-canvas.left)/this.bounds.width)*2-1,
      1-((r.top+r.height/2-canvas.top-this.bounds.top)/this.bounds.effectHeight)*2,
      r.width/this.bounds.width,r.height/this.bounds.effectHeight];
    const started=!changed&&this.glyph?this.glyph.started:performance.now();
    this.glyph={text:row.textContent,texture,rect,count:raster.points.length/4,started,palette:raster.palette,texel:[1/raster.source.width,1/raster.source.height],maskScale:raster.scale};
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER,this.glyphBuffer);this.gl.bufferData(this.gl.ARRAY_BUFFER,raster.points,this.gl.DYNAMIC_DRAW);
    this.setGpuLyrics(true);this.canvas.dataset.lyricFallback='false';this.canvas.setAttribute('aria-label','音乐三维舞台，当前歌词：'+row.textContent);this.dirty=true;
  }
  drawLyric(includeForeground=true){
    if(!this.glyph)return;const gl=this.gl,glyph=this.glyph;
    const age=this.reduced.matches?2:Math.max(0,(performance.now()-glyph.started)/1000);
    const progress=(parseFloat(this.lyricsElement?.style.getPropertyValue('--line-progress'))||0)/100;
    const layers=lyricStageLayers(glyph.rect,this.layout);gl.depthMask(false);
    const uniforms=(info,layer)=>{
      const u=this.use(info);gl.uniform4fv(u.rect,layer.rect);gl.uniform4fv(u.plane,layer.plane);
      gl.uniform1f(u.roll,layer.roll);gl.uniform1f(u.layer,layer.layer);gl.uniform1f(u.alpha,layer.alpha);
      gl.uniform1f(u.age,age);gl.uniform1f(u.progress,progress);gl.uniform2fv(u.texel,glyph.texel);
      gl.uniform3fv(u.colorA,glyph.palette.colorA);gl.uniform3fv(u.colorB,glyph.palette.colorB);gl.uniform3fv(u.outline,glyph.palette.outline);
      gl.uniform1f(u.stroke,glyph.palette.stroke*glyph.maskScale);gl.uniform1f(u.angle,glyph.palette.angle);return u;
    };
    for(const layer of includeForeground?layers:layers.slice(0,1)){
      const u=uniforms(this.textProgram,layer),pos=this.textProgram.pos;
      gl.bindBuffer(gl.ARRAY_BUFFER,this.quad);gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,glyph.texture);gl.uniform1i(u.tex,0);gl.drawArrays(gl.TRIANGLES,0,6);gl.disableVertexAttribArray(pos);
    }
    if(!this.reduced.matches&&(age<1||this.dynamics.kick>.02||this.dynamics.treble>.02)){
      uniforms(this.glyphProgram,layers[0]);const seed=this.glyphProgram.seed;gl.bindBuffer(gl.ARRAY_BUFFER,this.glyphBuffer);
      gl.enableVertexAttribArray(seed);gl.vertexAttribPointer(seed,4,gl.FLOAT,false,0,0);gl.drawArrays(gl.POINTS,0,glyph.count);gl.disableVertexAttribArray(seed);
    }
  }
  drawInteraction(){
    if(!this.pointer.strength&&!this.pointer.bursts.length)return;
    const gl=this.gl,info=this.interactionProgram;this.use(info);gl.disable(gl.DEPTH_TEST);gl.depthMask(false);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.quad);gl.enableVertexAttribArray(info.pos);gl.vertexAttribPointer(info.pos,2,gl.FLOAT,false,0,0);
    gl.drawArrays(gl.TRIANGLES,0,6);gl.disableVertexAttribArray(info.pos);
    if(this.pointer.bursts.length){
      const spark=this.sparkProgram,u=this.use(spark);gl.bindBuffer(gl.ARRAY_BUFFER,this.particleBuffer);gl.enableVertexAttribArray(spark.seed);gl.vertexAttribPointer(spark.seed,4,gl.FLOAT,false,0,0);
      for(const b of this.pointer.bursts){gl.uniform4f(u.burst,b.x,b.y,b.age,1);gl.drawArrays(gl.POINTS,0,144);}
      gl.disableVertexAttribArray(spark.seed);
    }
    gl.enable(gl.DEPTH_TEST);
  }
  draw() {
    const gl=this.gl;if(!gl||this.lost||this.destroyed||!this.bounds||this.canvas.dataset.gpuReady!=='true')return;
    gl.depthMask(true);gl.viewport(0,0,this.canvas.width,this.canvas.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.viewport(0,0,this.canvas.width,Math.round(this.bounds.effectHeight*this.dpr));
    gl.enable(gl.DEPTH_TEST);gl.depthMask(false);
    if(this.previousPhoto)this.drawPhoto(this.previousPhoto,1-this.photoMix,true);
    this.drawPhoto(this.currentPhoto,this.previousPhoto?this.photoMix:1,true);
    if(this.previousPhoto)this.drawPhoto(this.previousPhoto,1-this.photoMix);
    this.drawPhoto(this.currentPhoto,this.previousPhoto?this.photoMix:1);
    const stars=this.particleProgram;this.use(stars);gl.bindBuffer(gl.ARRAY_BUFFER,this.particleBuffer);gl.enableVertexAttribArray(stars.seed);gl.vertexAttribPointer(stars.seed,4,gl.FLOAT,false,0,0);gl.drawArrays(gl.POINTS,0,this.layout.particles);gl.disableVertexAttribArray(stars.seed);
    const trails=this.trailProgram;this.use(trails);gl.bindBuffer(gl.ARRAY_BUFFER,this.trailBuffer);gl.enableVertexAttribArray(trails.seed);gl.vertexAttribPointer(trails.seed,4,gl.FLOAT,false,0,0);gl.drawArrays(gl.TRIANGLES,0,this.trailCount);gl.disableVertexAttribArray(trails.seed);
    this.drawLyric();this.drawInteraction();this.canvas.dataset.frames=String(++this.frames);
  }
  releaseGpu(){const gl=this.gl;if(gl&&!this.lost){gl.useProgram(null);for(const buffer of this.buffers)gl.deleteBuffer(buffer);for(const program of this.programs)gl.deleteProgram(program);for(const shader of this.shaders)gl.deleteShader(shader);if(this.glyph?.texture)gl.deleteTexture(this.glyph.texture);for(const photo of [this.currentPhoto,this.previousPhoto])if(photo?.texture)gl.deleteTexture(photo.texture);}for(const photo of [this.currentPhoto,this.previousPhoto])if(photo)photo.texture=null;this.glyph=null;this.setGpuLyrics(false);this.programs=[];this.buffers=[];this.shaders=[];}
  destroy(){this.destroyed=true;this.photoGeneration=(this.photoGeneration||0)+1;cancelAnimationFrame(this.frameId);this.observer.disconnect();this.lyricObserver.disconnect();this.audio.removeEventListener('play', this.onPlay);this.audio.removeEventListener('timeupdate',this.onLyricTime);this.audio.removeEventListener('seeked',this.onLyricTime);this.reduced.removeEventListener('change',this.onMotion);this.canvas.removeEventListener('webglcontextlost',this.onLoss);this.canvas.removeEventListener('webglcontextrestored',this.onRestore);window.removeEventListener('resize',this.onResize);this.pointerHost.removeEventListener('pointermove',this.onPointerMove);this.pointerHost.removeEventListener('pointerleave',this.onPointerLeave);this.pointerHost.removeEventListener('pointerdown',this.onPointerDown);this.pointerHost.removeEventListener('pointercancel',this.onPointerReset);window.removeEventListener('blur',this.onPointerReset);this.pointer.reset();this.releaseGpu();this.source?.disconnect();this.analyser?.disconnect();this.context?.close();}
}
