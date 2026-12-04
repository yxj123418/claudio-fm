// Local-font masks follow the browser's actual line boxes, including custom fills.
export function wrapLyricText(text,measure,maxWidth) {
  const lines=[];let line='';
  for(const char of Array.from(text)){
    if(char==='\n'){lines.push(line);line='';continue;}
    if(line&&measure(line+char)>maxWidth){lines.push(line);line=char;}else line+=char;
  }
  if(line||!lines.length)lines.push(line);
  return lines;
}
export function glyphPoints(data,width,height,limit=4200) {
  const points=[];const stride=Math.max(2,Math.ceil(Math.sqrt(width*height/limit)));
  for(let y=stride;y<height-stride;y+=stride)for(let x=stride;x<width-stride;x+=stride){
    if(data[(y*width+x)*4+3]<80)continue;
    const seed=((x*73+y*31)%997)/997;
    points.push(x/width*2-1,1-y/height*2,seed,((x*17+y*91)%991)/991);
  }
  return new Float32Array(points);
}
// Read DOM wrapping instead of guessing it from character count or measuring a second layout.
export function lyricLineBoxes(row) {
  const ink=row.querySelector('.lyric-fill')||row,doc=row.ownerDocument;
  const walker=doc.createTreeWalker(ink,4),range=doc.createRange(),lines=[];
  const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
  let node;
  while((node=walker.nextNode())){
    const segments=segmenter?Array.from(segmenter.segment(node.data),x=>x.segment):Array.from(node.data);let offset=0;
    for(const text of segments){
      range.setStart(node,offset);offset+=text.length;range.setEnd(node,offset);
      const box=range.getBoundingClientRect();if(!box.height)continue;
      let line=lines.at(-1);
      if(!line||Math.abs(line.top-box.top)>1){line={text:'',left:box.left,right:box.right,top:box.top,bottom:box.bottom};lines.push(line);}
      line.text+=text;line.left=Math.min(line.left,box.left);line.right=Math.max(line.right,box.right);line.bottom=Math.max(line.bottom,box.bottom);
    }
  }
  range.detach();return lines;
}
const rgb=(value,fallback)=>/^#[0-9a-f]{6}$/i.test(value)?[1,3,5].map(i=>parseInt(value.slice(i,i+2),16)/255):fallback;
export function lyricPalette(style) {
  const read=name=>style.getPropertyValue('--lyric-'+name).trim();
  const solid=rgb(read('color'),[.85,.96,1]);
  const gradient=style.mode==='gradient';
  return {colorA:gradient?rgb(read('gradient-start'),solid):solid,colorB:gradient?rgb(read('gradient-end'),solid):solid,
    outline:rgb(read('stroke-color'),[.03,.07,.1]),stroke:Math.max(0,Math.min(1.5,parseFloat(read('stroke-width'))||0)),angle:(parseFloat(read('gradient-angle'))||90)*Math.PI/180};
}
export function makeLyricTexture(row) {
  const ink=row.querySelector('.lyric-fill')||row,style=getComputedStyle(ink),box=ink.getBoundingClientRect(),lines=lyricLineBoxes(row);
  if(!lines.length||!box.width||!box.height)return null;
  const pad=5,rect={left:Math.min(box.left,...lines.map(x=>x.left))-pad,top:Math.min(box.top,...lines.map(x=>x.top))-pad,
    width:Math.max(box.right,...lines.map(x=>x.right))-Math.min(box.left,...lines.map(x=>x.left))+pad*2,
    height:Math.max(box.bottom,...lines.map(x=>x.bottom))-Math.min(box.top,...lines.map(x=>x.top))+pad*2};
  const scale=Math.min(2,2048/rect.width,1024/rect.height,Math.sqrt(1048576/(rect.width*rect.height)));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(rect.width*scale));canvas.height=Math.max(1,Math.ceil(rect.height*scale));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Lyric mask canvas unavailable');ctx.scale(scale,scale);
  ctx.font=style.fontStyle+' '+style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
  if('letterSpacing' in ctx)ctx.letterSpacing=style.letterSpacing;
  if('fontKerning' in ctx)ctx.fontKerning=style.fontKerning;
  ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.fillStyle='#fff';
  for(const line of lines){const metrics=ctx.measureText(line.text),ascent=metrics.fontBoundingBoxAscent??parseFloat(style.fontSize)*.8,descent=metrics.fontBoundingBoxDescent??parseFloat(style.fontSize)*.2;
    const baseline=line.top+(line.bottom-line.top-ascent-descent)/2+ascent;
    ctx.fillText(line.text,line.left-rect.left,baseline-rect.top);
  }
  const points=glyphPoints(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
  const paletteStyle=getComputedStyle(row);return {source:canvas,rect,points,lines,scale,palette:lyricPalette({getPropertyValue:name=>paletteStyle.getPropertyValue(name),mode:row.dataset.lyricMode})};
}
