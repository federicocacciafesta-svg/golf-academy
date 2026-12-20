// Offline, time-grid pose analysis. No club or impact inference.
export const LANDMARKS=[0,7,8,11,12,13,14,15,16,23,24,25,26,27,28];
const median=a=>{const b=a.filter(Number.isFinite).sort((x,y)=>x-y);return b.length?b[Math.floor(b.length/2)]:null};
const round=(v,d=1)=>Number.isFinite(v)?Math.round(v*10**d)/10**d:null;
const range=a=>a.length?Math.max(...a)-Math.min(...a):0;
export function packPose(p,t){return {t:round(t,2),p:p?LANDMARKS.map(i=>{const q=p[i];return q?[round(q.x,5),round(q.y,5),round(q.z,5),round(q.visibility,3)]:null}):null}}
export function analyzePose(frames,{aspect=1,angle='back',hand='right'}={}){
 const valid=q=>q&&Number.isFinite(q[0])&&Number.isFinite(q[1])&&q[3]>=.45;
 const raw=frames.map(f=>{const get=i=>f.p?.[LANDMARKS.indexOf(i)],pairs=[[11,23],[12,24]].filter(([a,b])=>valid(get(a))&&valid(get(b))),w=[get(hand==='right'?15:16),get(hand==='right'?16:15)],ws=w.filter(valid);
 const avg=(a,k)=>a.reduce((s,q)=>s+q[k],0)/a.length;
 const torso=pairs.length?median(pairs.map(([a,b])=>Math.hypot((get(a)[0]-get(b)[0])*aspect,get(a)[1]-get(b)[1]))):null;
 const hips=[get(23),get(24)],shoulders=[get(11),get(12)],strict=[...hips,...shoulders,...w].every(q=>valid(q)&&q[3]>=.55);
 const h=torso>.045&&ws.length?(avg(pairs.map(x=>get(x[1])),1)-avg(ws,1)):null;
 return {t:f.t,torso,h,wx:ws.length?avg(ws,0)*aspect:null,wy:ws.length?avg(ws,1):null,head:valid(get(0))?get(0)[0]*aspect:null,hip:hips.every(valid)?avg(hips,0)*aspect:null,tilt:hips.every(valid)&&shoulders.every(valid)?Math.atan2(Math.abs(avg(shoulders,0)-avg(hips,0))*aspect,Math.abs(avg(shoulders,1)-avg(hips,1)))*180/Math.PI:null,shoulderSpan:shoulders.every(valid)?(shoulders[0][0]-shoulders[1][0])*aspect:null,full:strict};});
 const scale=median(raw.map(x=>x.torso));if(!(scale>.045))return {records:[],trace:raw};
 const s=raw.map((x,i)=>{const a=raw.slice(Math.max(0,i-1),i+2);return {...x,h:Number.isFinite(x.h)?median(a.map(y=>y.h))/scale:null,wx:Number.isFinite(x.wx)?median(a.map(y=>y.wx))/scale:null,wy:Number.isFinite(x.wy)?median(a.map(y=>y.wy))/scale:null}});
 const records=[];let cursor=0;
 const ok=x=>Number.isFinite(x?.h);
 while(cursor<s.length-10){
 let start=-1,base=null;
 for(let i=cursor;i<s.length-10;i++){const a=s.slice(i,i+7);if(a.every(ok)&&a.at(-1).t-a[0].t>=160&&range(a.map(x=>x.h))<.20&&range(a.map(x=>x.wx))<.25&&range(a.map(x=>x.wy))<.20&&median(a.map(x=>x.h))<.7){start=i+6;base=median(a.map(x=>x.h));break}}
 if(start<0)break;
 let onset=-1;
 for(let i=start+1;i<s.length;i++){if(s[i].t-s[start].t>3500)break;if(ok(s[i])&&s[i].h>base+.30){onset=i;break}}
 if(onset<0){cursor=start+1;continue}
 let best=null;
 for(let low=onset+3;low<s.length-3&&s[low].t-s[onset].t<3500;low++){
 if(!ok(s[low])||s[low].h>base+.30)continue;
 const left=s.slice(onset,low).filter(ok);if(!left.length)continue;
 const peak=left.reduce((a,b)=>a.h>b.h?a:b);
 if(peak.h-base<.65||peak.h-s[low].h<.55||s[low].t-peak.t<80||s[low].t-peak.t>950)continue;
 const after=s.slice(low+1).filter(x=>x.t-s[low].t<=850&&ok(x));
 const finish=after.find(x=>x.h>base+.55&&x.h-s[low].h>.50);if(!finish)continue;
 const pi=s.indexOf(peak);let addr=onset-1;
 while(addr>start&&ok(s[addr-1])&&s[addr-1].h>base+.10)addr--;
 const rise=peak.t-s[addr].t,fall=s[low].t-peak.t;
 if(rise<180||rise>2500)continue;
 const score=(peak.h-base)+(finish.h-s[low].h)*.5-Math.abs(Math.log((rise/fall)/2.5))*.18;
 if(!best||score>best.score)best={addr,pi,low,finish:s.indexOf(finish),score};
 }
 if(!best){cursor=onset+1;continue}
 const {addr,pi,low,finish}=best,a=s[addr],p=s[pi],l=s[low],f=s[finish],seg=s.slice(addr,finish+1),n=seg.length,good=seg.filter(ok),strict=seg.filter(x=>x.full).length/n;
 const maxGap=Math.max(0,...good.slice(1).map((x,i)=>x.t-good[i].t)),coverage=good.length/n;
 const excursion=k=>{const q=seg.map(x=>x[k]).filter(Number.isFinite);if(q.length/n<.85||q.length<8)return null;const smooth=q.map((v,i)=>median(q.slice(Math.max(0,i-1),i+2))).sort((a,b)=>a-b);return round(100*(smooth[Math.floor(.95*(smooth.length-1))]-smooth[Math.floor(.05*(smooth.length-1))])/scale)};
 const timing=coverage>=.85&&maxGap<=100&&strict>=.6;
 records.push({schema:4,angle,hand,phaseTimes:{address:a.t,backswingHigh:p.t,handsLow:l.t,followThrough:f.t},durationMs:round(f.t-a.t,0),samples:n,maxGapMs:round(maxGap,0),fullTrackingFraction:round(strict,2),missingSamples:n-good.length,headExcursionTorsoPct:excursion('head'),hipExcursionTorsoPct:excursion('hip'),addressTiltDeg:angle==='back'?round(median(s.slice(Math.max(0,addr-5),addr+1).map(x=>x.tilt))):null,riseMs:timing?round(p.t-a.t,0):null,fallMs:timing?round(l.t-p.t,0):null,riseFallRatio:timing?round((p.t-a.t)/(l.t-p.t),2):null,quality:strict>=.8&&maxGap<=100?'good':strict>=.4&&coverage>=.7?'partial':'limited',timingConfidence:timing?'provisional':'insufficient',method:'offline-pose-v1'});
 cursor=finish+8;
 }
 return {records,trace:s.map(x=>({t:x.t,h:round(x.h,3),wx:round(x.wx,3),wy:round(x.wy,3),shoulderSpan:round(x.shoulderSpan,4),full:x.full}))};
}
