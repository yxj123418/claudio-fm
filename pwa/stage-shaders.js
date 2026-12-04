// Original Claudio shaders: one perspective camera, album backdrop, floating cover,
// world-space lyric planes and fine light trails. No upstream code/assets are embedded.
const PROJECT = `
uniform vec2 u_projection,u_shake;
uniform vec3 u_camera;
vec4 project(vec3 p){
  p.xz=mat2(cos(u_camera.x),sin(u_camera.x),-sin(u_camera.x),cos(u_camera.x))*p.xz;
  p.yz=mat2(cos(u_camera.y),sin(u_camera.y),-sin(u_camera.y),cos(u_camera.y))*p.yz;
  p.xy+=u_shake;p.z-=8.5/u_camera.z;
  return vec4(p.xy*u_projection,-1.002*p.z-.2002,-p.z);
}
vec3 palette(float t){return mix(vec3(.28,.65,.83),vec3(.61,.56,.9),.5+.5*sin(t));}
`;
const POINTER_PROJECT = `
uniform vec3 u_pointer;uniform vec2 u_viewport;uniform vec4 u_bursts[4];
vec4 interact(vec4 p){
  vec2 aspect=vec2(u_viewport.x/max(1.,u_viewport.y),1.);
  vec2 at=p.xy/max(.001,p.w),delta=(at-u_pointer.xy)*aspect;
  float distance=length(delta);vec2 shift=delta/max(.025,distance)*exp(-distance*distance*22.)*.028*u_pointer.z;
  for(int i=0;i<4;i++){
    vec2 d=(at-u_bursts[i].xy)*aspect;float r=length(d),age=u_bursts[i].z;
    float wave=exp(-pow((r-age*.7)/.075,2.))*(1.-smoothstep(.1,1.15,age))*u_bursts[i].w;
    shift+=d/max(.025,r)*wave*.035;
  }
  p.xy+=shift/aspect*p.w;return p;
}
`;
export const TRAIL_VERT=`
precision highp float;attribute vec4 a_seed;
uniform float u_time,u_bass,u_mid,u_high,u_kick,u_dpr;
varying float v_t,v_edge,v_seed;
${PROJECT}
${POINTER_PROJECT}
void main(){
  float angle=a_seed.x*6.2831853-.22+sin(u_time*.10+a_seed.x*4.)*.08;
  float t=a_seed.z,radius=(.22+pow(t,1.26)*15.)*a_seed.y;
  vec3 p=vec3(-1.8+cos(angle)*radius,.45+sin(angle)*radius*.70,-22.+t*29.);
  p.xy+=vec2(sin(t*3.+a_seed.x*17.+u_time*.18),cos(t*4.+a_seed.x*11.))
    *t*t*(.22+u_mid*.45);
  vec2 normal=vec2(-sin(angle),cos(angle));
  p.xy+=normal*a_seed.w*(.014+t*.018)*(1.+u_kick*.45);
  v_t=t;v_edge=a_seed.w;v_seed=a_seed.x;gl_Position=interact(project(p));
}`;
export const TRAIL_FRAG=`
precision highp float;uniform float u_time,u_mid,u_high,u_kick;
varying float v_t,v_edge,v_seed;
void main(){
  float glint=pow(.5+.5*sin(v_t*21.-u_time*4.+v_seed*33.),28.);
  float edge=1.-smoothstep(.2,1.,abs(v_edge));
  float alpha=edge*smoothstep(0.,.2,v_t)*(.10+u_mid*.19+glint*(.32+u_high*.4)+u_kick*.13);
  vec3 color=mix(vec3(.43,.51,.63),vec3(.8,.9,1.),glint);
  gl_FragColor=vec4(color*alpha,alpha);
}`;
export const PARTICLE_VERT=`
precision highp float;attribute vec4 a_seed;
uniform float u_time,u_bass,u_mid,u_high,u_kick,u_dpr;
varying float v_alpha,v_color,v_blur;
${PROJECT}
${POINTER_PROJECT}
void main(){
  float angle=a_seed.x*6.2831853,depth=a_seed.z*32.-25.;
  float radius=2.9+a_seed.y*8.;
  vec3 p=vec3(cos(angle)*radius,sin(angle)*radius*.63,depth);
  p.x+=sin(depth*.27+u_time*.3+angle*2.)*(.45+u_mid*.55);
  p.y+=cos(angle*3.+u_time*.4+depth*.2)*(.3+u_mid*.45);
  p.xy*=1.+u_kick*.12;p.z=mod(depth+u_time*(.6+a_seed.w*.35)+25.,32.)-25.;
  gl_Position=interact(project(p));
  v_blur=smoothstep(7.,22.,abs(p.z+2.));
  gl_PointSize=clamp((1.+a_seed.w*2.+u_high*2.+v_blur*2.)*u_dpr*8.5/(8.5-p.z),1.,10.);
  v_alpha=(.08+a_seed.w*.15+u_high*.16+u_kick*.1)*smoothstep(-25.,-12.,p.z);
  v_color=a_seed.x*5.+a_seed.z*3.;
}`;
export const PARTICLE_FRAG=`
precision highp float;varying float v_alpha,v_color,v_blur;
${PROJECT}
void main(){float r=length(gl_PointCoord-.5)*2.;float a=pow(max(0.,1.-r*r),2.+v_blur*2.)*v_alpha;
vec3 color=mix(palette(v_color),vec3(1.,.88,.70),pow(.5+.5*sin(v_color*2.),16.)*.4);
gl_FragColor=vec4(color*a,a);}`;
export const PHOTO_VERT=`
precision highp float;attribute vec2 a_pos;uniform vec2 u_size;
uniform vec4 u_plane;uniform float u_roll,u_layer;
varying vec2 v_uv;
${PROJECT}
void main(){v_uv=a_pos*.5+.5;vec3 p=vec3(a_pos*u_size,0.);
  p.xy=mat2(cos(u_roll),sin(u_roll),-sin(u_roll),cos(u_roll))*p.xy;
  p.xz=mat2(cos(u_plane.w),sin(u_plane.w),-sin(u_plane.w),cos(u_plane.w))*p.xz;
  p+=u_plane.xyz;gl_Position=project(p);
}`;
export const PHOTO_FRAG=`
precision highp float;uniform sampler2D u_tex;uniform vec2 u_cover;
uniform float u_alpha,u_layer;varying vec2 v_uv;
void main(){
  vec2 uv=(v_uv-.5)*u_cover+.5;
  vec3 color=texture2D(u_tex,vec2(uv.x,1.-uv.y)).rgb;
  float alpha=u_alpha;
  if(u_layer<.5){
    float vignette=1.-smoothstep(.12,.74,length((v_uv-.5)*vec2(.9,1.)));
    color=mix(vec3(dot(color,vec3(.2126,.7152,.0722))),color,.83);
    color*=.10+.24*vignette;color*=1.-smoothstep(.56,1.,v_uv.x)*.42;
  }else{
    vec2 edge=abs(v_uv-.5);float mask=1.-smoothstep(.497,.5,max(edge.x,edge.y));
    if(mask<.001)discard;
    color*=.88;float rim=smoothstep(.491,.499,max(edge.x,edge.y))*.12;
    color+=vec3(.55,.67,.82)*rim;alpha*=mask;
  }
  gl_FragColor=vec4(color*alpha,alpha);
}`;
const TEXT_PROJECT=`
uniform vec4 u_rect,u_plane;
uniform float u_age,u_progress,u_roll,u_layer,u_bass,u_kick;
vec4 projectText(vec2 local,vec3 offset){
  float enter=pow(max(0.,1.-u_age/.65),3.);
  vec3 p=vec3(local*u_rect.zw*8.5/u_projection,0.)+offset;
  float tilt=u_plane.w+enter*.10;
  p.xy=mat2(cos(u_roll),sin(u_roll),-sin(u_roll),cos(u_roll))*p.xy;
  p.xz=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*p.xz;
  p+=u_plane.xyz;p.y-=enter*.09;p.z-=enter*.22;p.z+=u_layer*(u_bass*.12+u_kick*.13);
  return project(p);
}
`;
export const TEXT_VERT=`
precision highp float;attribute vec2 a_pos;varying vec2 v_uv;
${PROJECT}
${TEXT_PROJECT}
void main(){v_uv=a_pos*.5+.5;gl_Position=projectText(a_pos,vec3(0.));}`;
export const TEXT_FRAG=`
precision highp float;uniform sampler2D u_tex;
uniform float u_age,u_progress,u_bass,u_kick,u_stroke,u_angle,u_layer,u_alpha;
uniform vec2 u_texel;uniform vec3 u_colorA,u_colorB,u_outline;varying vec2 v_uv;
float maskAt(vec2 p){return texture2D(u_tex,vec2(p.x,1.-p.y)).a;}
void main(){
  float face=maskAt(v_uv),edge=face,halo=0.;
  for(int i=0;i<8;i++){
    float angle=float(i)*.78539816;vec2 direction=vec2(cos(angle),sin(angle));
    edge=max(edge,maskAt(v_uv+direction*u_texel*u_stroke));
    halo+=maskAt(v_uv+direction*u_texel*4.5)*.125;
  }
  float arrival=smoothstep(.06,.42,u_age);
  float beat=min(.35,u_bass*.10+u_kick*.25);
  float sweep=1.-smoothstep(u_progress-.025,u_progress+.025,v_uv.x);
  float gradient=clamp(dot(v_uv-.5,vec2(sin(u_angle),cos(u_angle)))+.5,0.,1.);
  vec3 ink=mix(u_colorA,u_colorB,gradient);
  ink=mix(ink,vec3(1.,.96,.83),sweep*.12);
  float glow=halo*(.055+beat*.22)*(1.-edge);
  float border=max(0.,edge-face)*.70;
  float alpha=clamp(face+border+glow,0.,1.)*arrival*u_alpha;
  vec3 color=ink*face+u_outline*border+mix(ink,vec3(.6,.87,1.),.28)*glow;
  if(u_layer>.5){color=mix(color,vec3(.66,.72,.93)*face,.35);}
  gl_FragColor=vec4(color*arrival*u_alpha,alpha);
}`;
export const GLYPH_VERT=`
precision highp float;attribute vec4 a_seed;uniform float u_dpr,u_high;
varying float v_alpha,v_hue;
${PROJECT}
${TEXT_PROJECT}
void main(){
  float assemble=pow(max(0.,1.-u_age/.72),3.);
  float theta=a_seed.z*6.2831853;
  vec3 scatter=vec3(cos(theta)*assemble*1.1,sin(theta)*assemble*.65,assemble*(a_seed.w*2.-1.));
  float accent=step(.93,a_seed.w)*min(.22,u_kick*.12+u_high*.08);
  scatter.z+=accent*sin(a_seed.z*60.)*.04;
  gl_Position=projectText(a_seed.xy,scatter);
  gl_PointSize=(1.+assemble*1.6+accent*1.1)*u_dpr;
  v_alpha=(1.-smoothstep(.18,.7,u_age))*.68+accent;v_hue=a_seed.z;
}`;
export const GLYPH_FRAG=`
precision highp float;uniform vec3 u_colorA,u_colorB;varying float v_alpha,v_hue;
void main(){float r=length(gl_PointCoord-.5)*2.;float a=max(0.,1.-r*r)*v_alpha;
vec3 c=mix(mix(u_colorA,u_colorB,v_hue),vec3(.85,.98,1.),.22);gl_FragColor=vec4(c*a,a);}`;

// Mouse-only screen-space glow, travelling rings and short-lived sparks; no extra canvas.
export const INTERACTION_VERT=`
precision highp float;attribute vec2 a_pos;varying vec2 v_at;
void main(){v_at=a_pos;gl_Position=vec4(a_pos,0.,1.);}
`;
export const INTERACTION_FRAG=`
precision highp float;varying vec2 v_at;
uniform vec3 u_pointer;uniform vec2 u_viewport;uniform vec4 u_bursts[4];
void main(){
  vec2 aspect=vec2(u_viewport.x/max(1.,u_viewport.y),1.);
  float distance=length((v_at-u_pointer.xy)*aspect);
  float glow=exp(-distance*distance*65.)*.065*u_pointer.z;
  float ring=0.;
  for(int i=0;i<4;i++){
    float age=u_bursts[i].z,r=length((v_at-u_bursts[i].xy)*aspect);
    float fade=(1.-smoothstep(.05,1.15,age))*u_bursts[i].w;
    ring+=exp(-pow((r-age*.7)/.006,2.))*fade*.30;
    glow+=exp(-r*r*18.)*fade*.045;
  }
  float alpha=min(.55,ring+glow);gl_FragColor=vec4(mix(vec3(.38,.77,1.),vec3(.79,.98,1.),ring/max(.001,alpha))*alpha,alpha);
}
`;
export const SPARK_VERT=`
precision highp float;attribute vec4 a_seed;
uniform vec4 u_burst;uniform vec2 u_viewport;uniform float u_dpr;
varying float v_alpha;varying vec3 v_color;
void main(){
  float age=u_burst.z,t=age/1.15,angle=a_seed.x*6.2831853;
  vec2 aspect=vec2(u_viewport.x/max(1.,u_viewport.y),1.);
  vec2 direction=vec2(cos(angle),sin(angle));
  float distance=(.09+a_seed.y*.46)*(1.-pow(1.-min(1.,t),2.));
  vec2 position=u_burst.xy+direction*distance/aspect;
  position.y-=t*t*.035;
  gl_Position=vec4(position,0.,1.);gl_PointSize=(1.5+a_seed.w*3.5)*(1.-t*.55)*u_dpr;
  v_alpha=(1.-smoothstep(.15,1.,t))*(.4+a_seed.z*.6)*u_burst.w;
  v_color=mix(vec3(.35,.8,1.),vec3(1.,.84,.58),a_seed.z);
}
`;
export const SPARK_FRAG=`
precision highp float;varying float v_alpha;varying vec3 v_color;
void main(){float r=length(gl_PointCoord-.5)*2.,a=pow(max(0.,1.-r*r),2.)*v_alpha;gl_FragColor=vec4(v_color*a,a);}
`;
