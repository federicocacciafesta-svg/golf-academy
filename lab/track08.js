// Temporal association for one player, one club, one clip. Never extrapolate an angle.
// The raw frame fit remains available even when temporal association is rejected.
import { axisDelta, axisDistance, fitFrame } from './shaft08.js';

export const VERSION = 'shaft-08.1';
const MAX_STEP_US = 50000;
const WINDOW_US = 66667;
const isFit = s => s?.status === 'candidate' && Number.isFinite(s.angleDeg) &&
  s.angleDeg >= 0 && s.angleDeg < 180 && s.lengthPx > 0 && Number.isFinite(s.lengthPx) &&
  s.endpoints?.length === 2 && s.endpoints.every(p => p.length === 2 && p.every(Number.isFinite));
const center = s => s.endpoints[0].map((x,i) => (x + s.endpoints[1][i]) / 2);
const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);

// Use consecutive presentation samples and the actual time interval.
function step(a,b) {
  if (!a || !b || b.frame !== a.frame+1 ||
      !Number.isSafeInteger(a.sourceTimestampUs) || !Number.isSafeInteger(b.sourceTimestampUs)) return null;
  const us = b.sourceTimestampUs - a.sourceTimestampUs;
  return us > 0 && us <= MAX_STEP_US ? us/1e6 : null;
}

// Weak detector proposals get a separate, stricter pixel test. They cannot
// contribute a measurement by themselves. Never modify the saved scores.
export function observe(w,h,boxes,readGray,previous=null) {
  const shaft = fitFrame(w,h,boxes,readGray);
  if (!previous || !isFit(previous.shaft) || isFit(shaft) || !Array.isArray(boxes)) return {shaft};
  const proposal = fitFrame(w,h,boxes,readGray,true);
  return isFit(proposal) ? {shaft,proposal} : {shaft};
}

function recover(left,row,right,height) {
  const m = row.proposal, a = left?.shaft, b = right?.shaft;
  if (!isFit(m) || !isFit(a) || !isFit(b) || isFit(row.shaft)) return null;
  const before = step(left,row), after = step(row,right);
  if (!before || !after || axisDistance(a.angleDeg,b.angleDeg)>24) return null;
  const t = before/(before+after);
  const pred = (a.angleDeg + axisDelta(a.angleDeg,b.angleDeg)*t + 180)%180;
  const ca = center(a), cb = center(b);
  const mid = ca.map((x,i)=>x+t*(cb[i]-x));
  const spatialErrorPx = distance(mid,center(m));
  const angularErrorDeg = axisDistance(pred,m.angleDeg);
  const lengths = [m.lengthPx,a.lengthPx,b.lengthPx];
  if (angularErrorDeg>4 || spatialErrorPx>.025*height ||
      Math.max(...lengths)>1.65*Math.min(...lengths)) return null;
  return {...m, mode:'temporal', supportFrames:[left.frame,right.frame],
    predictionResidualDeg:angularErrorDeg, predictionResidualPx:spatialErrorPx};
}

function compatible(a,b,height) {
  const dt = step(a,b);
  if (!dt) return false;
  const x = a.observation, y = b.observation;
  // Conservative projected-motion gates, not calibrated speed limits.
  if (!x || !y || axisDistance(x.angleDeg,y.angleDeg)>Math.min(42,5+940*dt)) return false;
  const far = Math.max(x.lengthPx,y.lengthPx), near = Math.min(x.lengthPx,y.lengthPx);
  if (far>2.6*near || distance(center(x),center(y))>height*(.022+3.1*dt)) return false;
  // Handle an endpoint swap when the estimated axis crosses 0/180 degrees.
  return x.endpoints.some(p=>y.endpoints.some(q=>distance(p,q)<=height*(.025+2.7*dt)));
}

export function linkShaft(rows,height) {
  if (!Array.isArray(rows) || !rows.length || !Number.isFinite(height) || height<=0) throw Error('Invalid timeline');
  let lastTime = -1;
  const samples = rows.map((r,i)=>{
    const us = r.sourceTimestampUs;
    if (!Number.isSafeInteger(r.frame) || r.frame < 0 || (i && r.frame<=rows[i-1].frame) ||
        (us!==null && (!Number.isSafeInteger(us) || us<=lastTime))) throw Error('Invalid frame or timestamp order');
    if (us!==null) lastTime=us;
    const observation=isFit(r.shaft) ? r.shaft : recover(rows[i-1],r,rows[i+1],height);
    // A rejected temporal proposal is internal. It is not a measurement.
    const {proposal,...base}=r;
    return {...base, observation, trackId:null, state:observation?'isolated':'missing'};
  });
  const segments=[];
  let start=0;
  while(start<samples.length) {
    if (!samples[start].observation) {start++;continue;}
    let end=start;
    while(end+1<samples.length && compatible(samples[end],samples[end+1],height)) end++;
    if (end-start+1>=3) {
      const id=segments.length+1;
      for(let j=start;j<=end;j++) {
        samples[j].trackId=id;
        samples[j].state='linked';
      }
      segments.push({id, firstFrame:samples[start].frame, lastFrame:samples[end].frame,
        frames:end-start+1, durationMs:(samples[end].sourceTimestampUs-samples[start].sourceTimestampUs)/1000});
    }
    start=end+1;
  }
  const linked=samples.filter(s=>s.state==='linked').length;
  const isolated=samples.filter(s=>s.state==='isolated').length;
  const recoveries=samples.filter(s=>s.observation?.mode==='temporal').length;
  return {rows:samples,segments,counts:{total:samples.length,linked,isolated,recoveries,
    direct:linked+isolated-recoveries,missing:samples.length-linked-isolated}};
}

// Map nominal 30 Hz event times to the closest actual presentation timestamp.
// There is no "nearest good" substitution. Every alternative retains its own PTS.
export function planFrames(timestamps,events=[],continuous=true,nominal=false){
  if (!timestamps.length || timestamps.some((t,i)=>!Number.isSafeInteger(t)||t<0||(i&&t<=timestamps[i-1])))
    throw Error('Invalid presentation timeline');
  if (continuous && nominal) throw Error('Continuous tracking requires source timestamps');
  const plan=timestamps.map((us,frame)=>({frame,sourceTimestampUs:nominal?null:us,timeMs:us/1000,labels:[],near:[]}));
  const used=new Set();
  for (const [k,e] of events.entries()) {
    if (!Number.isFinite(e.time_ms) || e.time_ms<0 || (k&&e.time_ms<=events[k-1].time_ms))
      throw Error('Invalid phase times');
    const t=Math.round(e.time_ms*1000);
    const idx=timestamps.reduce((i,x,j)=>Math.abs(x-t)<Math.abs(timestamps[i]-t)?j:i,0);
    if (Math.abs(timestamps[idx]-t)>16667 || used.has(idx)){
      if(!continuous)throw Error('Phase does not map to a distinct video sample');
      continue;
    }
    used.add(idx);
    plan[idx].labels.push(e.event);
    if([3,5,6].includes(k)){
      const radius=k===5?33334:WINDOW_US;
      for(const row of plan) {
        const offset=timestamps[row.frame]-timestamps[idx];
        if (offset!==0 && Math.abs(offset)<=radius) row.near.push({event:e.event,offsetUs:offset});
      }
    }
  }
  const frames=plan.filter(r=>continuous||r.labels.length||r.near.length);
  if (!frames.length) throw Error('No phase samples available');
  return frames;
}

export function phaseWindows(rows,events) {
  return events.map(e=>{
    const row=rows.find(r=>r.labels?.includes(e.event));
    const atPhase=row?{frame:row.frame,sourceTimestampUs:row.sourceTimestampUs,
      offsetFromEventMs:row.timeMs-e.time_ms,angleDeg:row.observation?.angleDeg??null,state:row.state}:null;
    const nearby=rows.filter(r=>r.near?.some(n=>n.event===e.event)&&r.observation)
      .map(r=>({frame:r.frame,sourceTimestampUs:r.sourceTimestampUs,angleDeg:r.observation.angleDeg,
        offsetFromSampleMs:r.near.find(n=>n.event===e.event).offsetUs/1000,state:r.state}));
    return {event:e.event,nominalMs:e.time_ms,atPhase,nearby};
  });
}
