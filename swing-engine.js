// Experimental 2D pose sequence detector; not club or impact tracking.
export function createSwingEngine(options={}){
 const angle=options.angle||'side', hand=options.hand||'right';
 let phase='idle',base=[],samples=[],lastGood=null,baseline=0,addr=null,high=null,low=null,through=null,coolUntil=0,missing=0;
 const finite=Number.isFinite, clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 const good=(p,q=.35)=>p&&finite(p.x)&&finite(p.y)&&finite(p.visibility)&&p.visibility>=q&&p.x>=-.02&&p.x<=1.02&&p.y>=-.02&&p.y<=1.02;
 const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
 const round=(n,d=1)=>Math.round(n*10**d)/10**d;
 function reset(){phase='idle';base=[];samples=[];addr=high=low=through=null;lastGood=null;missing=0;coolUntil=0}
 function read(p,t,aspect){
  if(!p||!finite(aspect)||aspect<=0)return null;
  const pairs=[[11,23],[12,24]].filter(([s,h])=>good(p[s])&&good(p[h]));
  const lead=hand==='right'?15:16,wrists=[lead,lead===15?16:15].filter(i=>good(p[i]));
  if(!pairs.length||!wrists.length)return null;
  const torso=mean(pairs.map(([a,b])=>Math.hypot((p[a].x-p[b].x)*aspect,p[a].y-p[b].y)));
  if(torso<.045)return null;
  const hipY=mean(pairs.map(([,b])=>p[b].y));
  const h=(hipY-mean(wrists.map(i=>p[i].y)))/torso;
  const strict=[11,12,23,24].every(i=>good(p[i],.55));
  const sx=strict?(p[11].x+p[12].x)/2*aspect:null,sy=strict?(p[11].y+p[12].y)/2:null;
  const hx=strict?(p[23].x+p[24].x)/2*aspect:null,hy=strict?(p[23].y+p[24].y)/2:null;
  return {t,h,torso,head:good(p[0],.55)?p[0].x*aspect:null,hip:hx,tilt:strict?Math.atan2(Math.abs(sx-hx),Math.abs(sy-hy))*180/Math.PI:null,full:strict&&wrists.length===2&&wrists.every(i=>good(p[i],.55)),wristCount:wrists.length};
 }
 function result(){
  if(!addr||!high||!low||!through||samples.length<5)return null;
  const n=samples.length, ref=addr.torso;
  const vals=k=>samples.filter(s=>finite(s[k])).map(s=>s[k]);
  const excursion=k=>{const a=vals(k);return a.length>=5&&a.length/n>=.8?round(100*(Math.max(...a)-Math.min(...a))/ref):null};
  const gaps=samples.slice(1).map((s,i)=>s.t-samples[i].t);
  const maxGap=Math.max(0,...gaps), tracking=round(100*samples.filter(s=>s.full).length/n,0);
  const timingOK=n>=8&&maxGap<=150&&high.t>addr.t&&low.t>high.t;
  const rise=high.t-addr.t,fall=low.t-high.t;
  return {schema:3,angle,hand,phaseTimes:{address:addr.t,backswingHigh:high.t,handsLow:low.t,followThrough:through.t},durationMs:Math.round(through.t-addr.t),samples:n,maxGapMs:Math.round(maxGap),fullTrackingFraction:tracking/100,missingSamples:missing,headExcursionTorsoPct:excursion('head'),hipExcursionTorsoPct:excursion('hip'),addressTiltDeg:angle==='back'&&finite(addr.tilt)?round(addr.tilt):null,riseMs:timingOK?Math.round(rise):null,fallMs:timingOK?Math.round(fall):null,riseFallRatio:timingOK?round(rise/fall,2):null,quality:tracking>=75&&maxGap<=150?'good':tracking>=40&&maxGap<=350?'partial':'limited'};
 }
 function finish(t){let record=result();phase='cool';coolUntil=t+1100;base=[];samples=[];addr=high=low=through=null;missing=0;return record}
 function step(p,t,aspect=1){
  const s=read(p,t,aspect);
  if(!s){missing++;if(lastGood!==null&&t-lastGood<=650)return {phase,tracking:'partial',record:null};const record=phase==='through'?finish(lastGood):null;reset();return {phase,tracking:'lost',record}}
  if(lastGood!==null&&t-lastGood>650){const record=phase==='through'?finish(lastGood):null;reset();lastGood=t;return {phase,tracking:'partial',record}}
  lastGood=t;const tracking=s.full?'good':'partial';
  if(phase==='cool'){if(t>=coolUntil){phase='idle';base=[]}return {phase,tracking,record:null}}
  if(phase==='idle'){
   if(s.h>.8){base=[];return {phase,tracking,record:null}}
   base.push(s);while(base.length>2&&t-base[0].t>1100)base.shift();
   if(base.length>=4&&t-base[0].t>=350&&Math.max(...base.map(v=>v.h))-Math.min(...base.map(v=>v.h))<.32){baseline=mean(base.map(v=>v.h));addr=s;phase='ready';missing=0}
   return {phase,tracking,record:null}
  }
  if(phase==='ready'){
   if(Math.abs(s.h-baseline)<.22)addr=s;
   if(s.h>baseline+.45){phase='up';high=s;samples=[addr,s];missing=0}
   return {phase,tracking,record:null}
  }
  samples.push(s);
  if(t-addr.t>5500){const record=phase==='through'?finish(t):null;reset();return {phase,tracking,record}}
  if(phase==='up'){
   if(s.h>high.h)high=s;
   if(high.h>baseline+.65&&s.h<high.h-.28&&t-high.t>45){phase='down';low=s}
  }else if(phase==='down'){
   if(s.h<low.h)low=s;
   if(low.h<baseline+.35&&s.h>baseline+.45&&s.h>low.h+.28&&t-addr.t>=350){phase='through';through=s}
  }else if(phase==='through'){
   if(t-through.t>=400||s.h<baseline+.15){return {phase:'cool',tracking,record:finish(t)}}
  }
  return {phase,tracking,record:null}
 }
 return {step,reset,flush:()=>phase==='through'?finish(lastGood):null,get phase(){return phase}}
}
