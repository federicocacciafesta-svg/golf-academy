// Usage: node lab/tests08/replay.mjs /path/to/shaft_temporal_audit/../ /path/to/EF-clips
// Decodes the original videos with FFmpeg. Requires the two archived result files.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {fitFrame,fitShaftPixels,luma} from '../shaft08.js';

const [audit,dir]=process.argv.slice(2);
const load=name=>JSON.parse(fs.readFileSync(join(audit,name,'results.json'),'utf8'));
const primary=load('shaft_visibility_audit').rows, adjacent=load('shaft_temporal_audit');
assert.equal(primary.length,72);
assert.equal(adjacent.length,64);
const w=512,h=910,size=w*h*3;
const all=[...primary,...adjacent], unique=new Set(all.map(r=>r.clip+'_'+r.frame));
assert.equal(unique.size,all.length);
const counts=[{},{}];
for(const id of new Set(all.map(r=>r.clip))){
  const path=join(dir,id+(id.startsWith('E')?'_30fps':'')+'.mp4');
  const raw=spawnSync('ffmpeg',['-v','error','-i',path,'-an','-f','rawvideo','-pix_fmt','rgb24','-'],
    {maxBuffer:240*1024*1024});
  assert.equal(raw.status,0,raw.error?.message||raw.stderr?.toString());
  for(const r of all.filter(r=>r.clip===id)){
    const gray=luma(raw.stdout.subarray(r.frame*size,(r.frame+1)*size),3);
    assert.equal(gray.length,w*h);
    const fit=fitShaftPixels(gray,w,h,r.boxes);
    const patch=fitFrame(w,h,r.boxes,(x,y,u,v)=>{
      const p=new Float32Array(u*v);
      for(let j=0;j<v;j++)p.set(gray.subarray((y+j)*w+x,(y+j)*w+x+u),j*u);
      return p;
    });
    const old=r.partial||r.rescue||r.shaft;
    const tag=id+'_'+r.frame;
    assert.equal(fit.status,old.status,tag);
    assert.equal(fit.angleDeg,old.angleDeg,tag);
    assert.equal(patch.status,fit.status,tag);
    assert.equal(patch.angleDeg,fit.angleDeg,tag);
    const hist=counts[primary.includes(r)?0:1];
    const mode=fit.status==='candidate'?fit.mode:'missing';
    hist[mode]=(hist[mode]||0)+1;
  }
}
assert.deepEqual(counts,[{grip:41,head:6,partial:4,missing:21},{grip:5,head:3,partial:6,missing:50}]);
console.log('Matched archived decisions and angles',counts);
