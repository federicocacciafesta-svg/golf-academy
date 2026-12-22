import test from 'node:test';
import assert from 'node:assert/strict';
import {fitShaftPixels,fitFrame,axisDistance,axisDelta,axisOf,luma,withheld} from '../shaft08.js';
import {linkShaft,planFrames,phaseWindows,observe,VERSION} from '../track08.js';
import {readFrames} from '../video08.js';
import {evaluate} from './reference.mjs';
import {createClubSessionCache} from '../club072-extra.js';

const w=240,h=220;
const box=(cls,xyxy,score=.9)=>({class:cls,xyxy,score});
const shaft=box(0,[40,35,180,175]),grip=box(2,[32,28,47,44]),head=box(1,[173,167,187,182]);
const bar=Float32Array.from({length:w*h},(_,i)=>Math.abs(i%w-5-Math.floor(i/w))<2?50:178);
const read=(x,y,u,v)=>{
  const p=new Float32Array(u*v);
  for(let i=0;i<v;i++)p.set(bar.subarray((i+y)*w+x,(i+y)*w+x+u),i*u);
  return p;
};
const fit=(angleDeg,cx=120)=>{
  const rad=angleDeg*Math.PI/180;
  const endpoints=[-50,50].map(d=>[cx+d*Math.cos(rad),110-d*Math.sin(rad)]);
  return {angleDeg,endpoints,lengthPx:100,mode:'grip',status:'candidate'};
};
const frames=angles=>angles.map((a,i)=>({frame:i,timeMs:i*1000/30,sourceTimestampUs:Math.round(i*1e6/30),
  shaft:a===null?withheld('missing'):fit(a)}));
test('axis wraps correctly and is invariant to swapping endpoints',()=>{
  assert.equal(axisDistance(179,1),2);
  assert.equal(axisDelta(1,179),-2);
  assert.equal(axisOf([2,10],[4,8]),45);
  assert.equal(axisOf([4,8],[2,10]),45);
});
test('RGB and RGBA produce identical luma',()=>{
  assert.deepEqual(luma([12,40,52,1,2,3],3),luma([12,40,52,255,1,2,3,200]));
  assert.throws(()=>luma([1]));
});
test('grip and head-only paths fit actual pixels at original coordinates',()=>{
  for (const [boxes,mode] of [[[shaft,grip,head],'grip'],[[shaft,grip],'grip'],[[shaft,head],'head']]){
    const f=fitFrame(w,h,boxes,read);
    assert.equal(f.mode,mode);assert.equal(f.angleDeg,135);
    assert.deepEqual(f.endpoints,fitShaftPixels(bar,w,h,boxes).endpoints);
  }
});
test('shaft alone needs a narrow strong region and continuous pixel support',()=>{
  const narrow=box(0,[72,30,91,190]);
  const image=Float32Array.from({length:w*h},(_,i)=>Math.abs(i%w-68-.12*Math.floor(i/w))<1.6?38:200);
  const a=fitShaftPixels(image,w,h,[narrow]);
  assert.equal(a.mode,'partial');assert.ok(axisDistance(a.angleDeg,97)<2 && a.status==='candidate');
  assert.equal(fitShaftPixels(image,w,h,[{...narrow,score:.7}]).angleDeg,null);
  assert.equal(fitShaftPixels(bar,w,h,[shaft]).angleDeg,null);
});
test('box alignment alone, bad inputs and duplicate anchors do not create a shaft',()=>{
  const blank=new Float32Array(w*h).fill(100);
  for(const bs of [[shaft,head,grip],[shaft,head],[],[grip,head]])
    assert.equal(fitShaftPixels(blank,w,h,bs).angleDeg,null);
  for (const bs of [[shaft,grip,grip],[shaft,shaft,head],[box(0,[-1,0,158,150]),grip],
    [shaft,box(1,[10,20,NaN,30])],[shaft,{...head,score:2}],null]){
    assert.equal(fitFrame(w,h,bs,()=>assert.fail('read invalid ROI')).angleDeg,null);
  }
});
test('linked runs require three consecutive compatible images and tolerate 180° crossing',()=>{
  const out=linkShaft(frames([178,0,2,null,4,5]),h);
  assert.deepEqual(out.rows.map(r=>r.trackId),[1,1,1,null,null,null]);
  assert.deepEqual(out.counts,{total:6,linked:3,isolated:2,recoveries:0,direct:5,missing:1});
  assert.equal(out.rows[3].observation,null);
  assert.equal(out.rows[4].state,'isolated');
});
test('large position, time and angular jumps split runs',()=>{
  const a=frames([30,31,32]);a[2].shaft=fit(32,210);
  const b=frames([30,31,32]);b[2].sourceTimestampUs=150000;
  const c=frames([30,31,32]);c[2].frame=3;
  for(const rows of [a,b,c,frames([31,29,100]),frames([0,0,0]).map(r=>({...r,sourceTimestampUs:null}))])
    assert.equal(linkShaft(rows,h).counts.linked,0);
  assert.throws(()=>linkShaft([a[0],a[0]],h));
  assert.throws(()=>linkShaft([{...a[0],sourceTimestampUs:NaN}],h));
});
test('temporal search needs a pixel proposal with direct bilateral evidence, never interpolates',()=>{
  const rows=frames([134,null,138]);
  for(const r of [rows[0],rows[2]])r.shaft=fitShaftPixels(bar,w,h,[shaft,grip]);
  const boxes=[{...shaft,score:.41},grip];
  Object.assign(rows[1],observe(w,h,boxes,read,rows[0]));
  assert.equal(boxes[0].score,.41);
  assert.equal(rows[1].shaft.angleDeg,null);
  const result=linkShaft(rows,h);
  assert.equal(result.counts.recoveries,1);
  assert.equal(result.rows[1].observation.angleDeg,135);
  assert.equal(result.rows[1].shaft.angleDeg,null);
  assert.equal(linkShaft(rows.slice(0,2),h).counts.recoveries,0);
  rows[1].proposal=fit(20);
  assert.equal(linkShaft(rows,h).counts.recoveries,0);
  rows[1].proposal=undefined;
  assert.equal(linkShaft(rows,h).rows[1].observation,null);
});
test('a nearby observation is never assigned to the requested phase',()=>{
  const ts=Array.from({length:61},(_,i)=>Math.round(i*1e6/60));
  const events=[1,3,5,8,11,13,16,24].map((i,j)=>({time_ms:i*1000/30,event:'p'+j}));
  const plan=planFrames(ts,events,false);
  const data=plan.map(r=>({...r,observation:r.frame===16?null:fit(114)}));
  const win=phaseWindows(data,events)[3];
  assert.equal(win.atPhase.angleDeg,null);
  assert.deepEqual(win.nearby.map(n=>n.frame),[12,13,14,15,17,18,19,20]);
  assert.equal(new Set(plan.map(r=>r.frame)).size,plan.length);
  assert.equal(planFrames(ts).length,ts.length);
  assert.throws(()=>planFrames([0,0]));
  assert.throws(()=>planFrames(ts,events,true,true));
});
test('nominal seeks never provide presentation timestamps',()=>{
  const e=[{time_ms:33,event:'x'}];
  assert.equal(planFrames([0,33333],e,false,true)[0].sourceTimestampUs,null);
});
test('annotation scoring recomputes from points and counts misses',()=>{
  const refs={width:w,height:h,schema:'shaft-reference-EF-01',
    labels:[0,1].map(frame=>({clip:'E01',frame,visibility:'long_visible',points:[[60,110],[180,110]],angleDeg:90}))};
  const data={width:w,height:h,mode:'all-source-frames',nominal:false,name:'E01_30fps.mp4',schema:VERSION,
    ...linkShaft(frames([179,null]),h)};
  const score=evaluate(refs,[data]);assert.equal(score.meanAbsoluteDifferenceDeg,1);
  assert.equal(score.strata.long_visible.labelled,2);
  assert.equal(score.matched,1);
  assert.deepEqual(evaluate({references:refs,score:{}},[data]),score);
  const invalid=structuredClone(data);
  invalid.rows[0].observation.angleDeg=100;
  assert.throws(()=>evaluate(refs,[invalid]),/Invalid fit/);
  invalid.rows[0].observation=null;
  assert.throws(()=>evaluate(refs,[invalid]),/Invalid observation/);
  assert.throws(()=>evaluate(refs,[{...data,nominal:true}]));
  assert.throws(()=>evaluate(refs,[data,data]));
  assert.throws(()=>evaluate({...refs,labels:[refs.labels[0],refs.labels[0]]},[data]));
});
test('verified session survives reuse and is discarded on provider change',async()=>{
  let released=0; const c=createClubSessionCache(async()=>({release(){released++;}}));
  const file={};const {session}=await c.acquire({},file,'wasm'); c.complete(session);
  const b=await c.acquire({},file,'wasm');assert.equal(b.warm,true); assert.equal(b.completed,1);
  const d=await c.acquire({},file,'webgpu');assert.equal(d.warm,false);assert.equal(released,1);
  await c.discard();assert.equal(released,2);
});

test('decode consumer checks actual PTS, releases frames and fails closed on cancellation or missing output',async()=>{
  const pts=[0,33333,66667,100000],plan=planFrames(pts);
  const src={timestamps:pts,pts,width:w,height:h,config:{},samples:pts.map(()=>({duration:1,timescale:30}))};
  let closed=0,skip=false;
  globalThis.EncodedVideoChunk=class{constructor(init){Object.assign(this,init);}};
  globalThis.VideoDecoder=class{
    constructor({output}){this.output=output;this.decodeQueueSize=0;}
    configure(){}
    decode({timestamp}){
      if(skip && timestamp===pts.at(-1))return;
      this.output({timestamp,displayWidth:w,displayHeight:h,close(){closed++;}});
    }
    flush(){}
    close(){}
  };
  try{
    const out=await readFrames(src,plan.slice(1,3),async()=>{});
    assert.equal(out.processed,2);assert.equal(closed,4);
    await assert.rejects(readFrames(src,plan,()=>{throw Error('stop');}),/stop/);
    assert.equal(closed,5);
    const ctrl=new AbortController();ctrl.abort();
    await assert.rejects(readFrames(src,plan,()=>{},ctrl.signal),/cancelled/);
    skip=true;
    await assert.rejects(readFrames(src,plan,()=>{}),/missing/);
  }finally{delete globalThis.VideoDecoder;delete globalThis.EncodedVideoChunk;}
});
