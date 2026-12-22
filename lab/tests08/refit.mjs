// Recompute the complete pixel and temporal path with fixed detections.
// node lab/tests08/refit.mjs original.mp4 analysis.json > refitted.json
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {basename,resolve} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {observe,linkShaft,planFrames,VERSION} from '../track08.js';
import {luma} from '../shaft08.js';

const [path,report]=process.argv.slice(2);
if(!path||!report)throw Error('Provide the original video and a full 0.8 JSON export');
const exported=JSON.parse(readFileSync(report,'utf8'));
const src=exported.club??exported;
const {name,width,height,rows:record}=src;
const id=x=>basename(x).replace(/\.[^.]+$/,'').replace(/_30fps$/,'');
assert.equal(id(path),id(name),'Clip IDs differ');
assert.ok(src.schema===VERSION && src.mode==='all-source-frames' && src.nominal===false);
assert.ok(record.length>0 && record.length<=720);

const file=resolve(path);
const {streams,frames}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v',
  '-show_entries','stream=width,height,time_base:frame=pts,width,height','-of','json',file],
  {encoding:'utf8',maxBuffer:2**21}));
assert.equal(streams.length,1);
assert.equal(frames.length,record.length);
assert.ok(frames.every(f=>f.width===width && f.height===height && Number.isSafeInteger(f.pts)));
const [num,den]=streams[0].time_base.split('/').map(Number);
const plan=planFrames(frames.map(f=>Math.round((f.pts-frames[0].pts)*1e6*num/den)));
for(const {frame,sourceTimestampUs} of plan){
  const r=record[frame];
  assert.ok(Array.isArray(r.boxes) && r.frame===frame && r.sourceTimestampUs===sourceTimestampUs,
    'Wrong frame index, timestamp or detections at '+frame);
}

const rows=[], rgb=Buffer.alloc(width*height*3);
const readGray=(x,y,w,h)=>{
  const patch=Buffer.allocUnsafe(w*h*3);
  for(let j=0;j<h;j++){
    const left=((y+j)*width+x)*3;
    rgb.copy(patch,j*w*3,left,left+w*3);
  }
  return luma(patch,3);
};
const decoder=spawn('ffmpeg',['-nostdin','-v','error','-noautorotate','-i',file,'-map','0:v:0',
  '-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'],{stdio:['ignore','pipe','inherit']});
const done=once(decoder,'close');
let used=0;
try{
  for await (const chunk of decoder.stdout){
    for(let offset=0;offset<chunk.length;){
      const size=Math.min(rgb.length-used,chunk.length-offset);
      chunk.copy(rgb,used,offset,offset+size);
      offset+=size;
      used+=size;
      if(used===rgb.length){
        const i=rows.length, boxes=record[i].boxes;
        rows.push({...plan[i],boxes,...observe(width,height,boxes,readGray,rows.at(-1))});
        used=0;
      }
    }
  }
  assert.equal((await done)[0],0,'FFmpeg failed');
}finally{
  if(decoder.exitCode===null)decoder.kill();
}
assert.equal(used,0);
assert.equal(rows.length,plan.length);
const result=linkShaft(rows,height);
const differences=result.rows.filter((r,i)=>{
  const old=record[i];
  return old.observation?.angleDeg!==r.observation?.angleDeg ||
    old.observation?.mode!==r.observation?.mode || r.state!==old.state || r.trackId!==old.trackId;
}).map(r=>r.frame);
console.error(name,'changes in angle, method, state or segment',differences.length);
console.log(JSON.stringify({schema:VERSION,name,width,height,mode:src.mode,nominal:false,
  source:'FFmpeg RGB24 with fixed detector boxes',differences,...result}));
