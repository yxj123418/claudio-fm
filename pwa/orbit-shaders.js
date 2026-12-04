// Claudio's compact WebGL backend for the ISC Warp ribbon geometry.
const PROJECTION = `
uniform vec2 u_projection;
uniform vec2 u_shake;
vec4 project(vec3 p) {
  p.xy += u_shake; p.z -= 7.6;
  return vec4(p.xy*u_projection, -1.002002*p.z-.2002002, -p.z);
}
vec3 rotate(vec3 p,vec3 r) {
  p.yz=mat2(cos(r.x),sin(r.x),-sin(r.x),cos(r.x))*p.yz;
  p.xz=mat2(cos(r.y),-sin(r.y),sin(r.y),cos(r.y))*p.xz;
  p.xy=mat2(cos(r.z),sin(r.z),-sin(r.z),cos(r.z))*p.xy;
  return p;
}`;
export const RIBBON_VERT = `
precision highp float;
attribute vec3 a_pos; attribute vec2 a_shape;
uniform float u_time,u_depth,u_index,u_width,u_bass,u_mid,u_high,u_kick;
varying float v_edge,v_level,v_depth,v_angle;
${PROJECTION}
void main(){
  vec3 p=a_pos;
  float angle=atan(p.y,p.x), ripple=sin(angle*5.0+u_time*1.6+u_index*.37);
  p.xy+=normalize(p.xy)*(a_shape.x*u_width*(.020+a_shape.y*.068)+ripple*(.07+u_mid*.20)+sin(angle*28.0+u_time*2.0)*u_high*.028);
  p.z=sin(angle*3.0+u_time+u_index*.42)*(.28+u_mid*.64);
  p=rotate(p,vec3(.28+.30*sin(u_time*.25+u_index*.17),.34*cos(u_time*.22+u_index*.23),u_time*.12+u_index*.09));
  p.xy*=1.0+u_kick*.075;
  p.z+=u_depth;
  p=rotate(p,vec3(.09,.16,0.0));
  gl_Position=project(p);
  v_edge=a_shape.x;v_level=a_shape.y;v_depth=u_depth;v_angle=angle;
}`;
export const RIBBON_FRAG = `
precision highp float;
uniform float u_time,u_index,u_glow,u_high,u_kick;
varying float v_edge,v_level,v_depth,v_angle;
void main(){
  vec3 cyan=vec3(.12,.83,1.0),violet=vec3(.68,.40,1.0),gold=vec3(1.0,.70,.30);
  float hue=.5+.5*sin(v_angle*1.4+u_index*.39+u_time*.17);
  vec3 color=mix(cyan,violet,hue);
  color=mix(color,gold,pow(max(0.0,sin(v_angle+u_index*.28)),12.0)*.8);
  float edge=pow(max(0.0,1.0-v_edge*v_edge),u_glow>.5?1.5:.45);
  float fog=clamp(1.0+v_depth/29.0,.045,1.0);
  float alpha=edge*fog*(u_glow>.5?.16:.67)*(.6+v_level*.5+u_kick*.15);
  gl_FragColor=vec4(color*alpha,alpha);
}`;
export const STREAK_VERT = `
precision highp float;
attribute vec4 a_seed;
uniform float u_time,u_high,u_dpr;
varying float v_alpha,v_hue;
${PROJECTION}
void main(){
  vec3 p=a_seed.xyz;p.z=mod(p.z+u_time*1.5+26.0,26.0)-24.0;
  p.xy=mat2(cos(u_time*.016),sin(u_time*.016),-sin(u_time*.016),cos(u_time*.016))*p.xy;
  gl_Position=project(p);
  gl_PointSize=clamp((1.6+a_seed.w*2.3+u_high*3.2)*u_dpr*6.0/(7.6-p.z),1.0,8.0);
  v_alpha=(.15+a_seed.w*.35+u_high*.3)*clamp(1.0+p.z/28.0,.1,1.0);v_hue=a_seed.w;
}`;
export const STREAK_FRAG = `
precision highp float;
varying float v_alpha,v_hue;
void main(){float r=length(gl_PointCoord-.5)*2.0;float a=(1.0-smoothstep(.0,1.0,r))*v_alpha;
vec3 c=mix(vec3(.25,.67,1.0),vec3(.85,.55,1.0),v_hue);gl_FragColor=vec4(c*a,a);}
`;
export const PHOTO_VERT = `
precision highp float;
attribute vec2 a_pos;
uniform vec2 u_size;uniform float u_time,u_mid,u_bass,u_kick;
varying vec2 v_uv;
${PROJECTION}
void main(){v_uv=a_pos*.5+.5;vec3 p=vec3(a_pos*u_size*(1.0+u_kick*.018),.8);
p=rotate(p,vec3(sin(u_time*.3)*u_bass*.025,cos(u_time*.24)*u_mid*.05,0.0));gl_Position=project(p);}
`;
export const PHOTO_FRAG = `
precision highp float;
uniform sampler2D u_tex;uniform float u_alpha;
varying vec2 v_uv;
void main(){
  vec2 q=abs(v_uv-.5)-vec2(.455);float sd=length(max(q,0.0))+min(max(q.x,q.y),0.0)-.04;
  float mask=1.0-smoothstep(-.003,.002,sd);if(mask<.001)discard;
  vec3 c=texture2D(u_tex,vec2(v_uv.x,1.0-v_uv.y)).rgb;
  float rim=smoothstep(-.012,-.003,sd)*.65;c=mix(c,vec3(.58,.72,.88),rim);
  float a=mask*u_alpha;gl_FragColor=vec4(c*a,a);
}`;
