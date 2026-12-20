// Experimental phase-conditioned, 2D observations; not a diagnosis.
export const events=['Address','Toe-up','Mid-backswing','Top','Mid-downswing','Impact','Mid-follow-through','Finish'];
export const indices=[0,7,8,11,12,13,14,15,16,23,24,25,26,27,28];
const finite=Number.isFinite, med=a=>{a=a.filter(finite).sort((a,b)=>a-b);return a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null};
const rnd=x=>finite(x)?Math.round(x*10)/10:null;
export function pack(p,t){return {t,p:p?indices.map(i=>{let q=p[i];return q?[q.x,q.y,q.z,q.visibility]:null}):null}}
export function decode(p,fps=30){
 const n=p.length;if(n<8||!finite(fps)||fps<=0||p.some(x=>x.length!==9||x.some(y=>!finite(y)||y<0)))throw Error('Invalid event probabilities');
 let dp=Array.from({length:8},()=>Array(n).fill(-Infinity)),prev=Array.from({length:8},()=>Array(n).fill(-1));
 const log=(i,k)=>Math.log(Math.max(p[i][k],1e-12));
 for(let i=0;i<n;i++)dp[0][i]=log(i,0);
 for(let k=1;k<8;k++){let best=-Infinity,j=-1;for(let i=1;i<n;i++){if(dp[k-1][i-1]>best){best=dp[k-1][i-1];j=i-1}dp[k][i]=best+log(i,k);prev[k][i]=j}}
 let i=dp[7].reduce((a,v,j)=>v>dp[7][a]?j:a,0),out=[];
 for(let k=7;k>=0;k--){out.unshift({event:events[k],ordered_frame:i,time_ms:1000*i/fps,score:p[i][k]});i=prev[k][i]}
 return out;
}
export function normalizeEvents(rows){
 const a=events.map(name=>rows.find(x=>x.event===name));
 if(a.some(x=>!x||!finite(x.time_ms)||x.time_ms<0)||a.some((x,i)=>i&&x.time_ms<=a[i-1].time_ms))throw Error('Eight strictly ordered phases required');
 return a;
}
export function phaseSampleIndices(rows,fps,n){const ev=normalizeEvents(rows);if(!finite(fps)||fps<=0||!Number.isInteger(n)||n<1)throw Error('Invalid sampling grid');return Array.from({length:n},(_,i)=>i).filter(i=>ev.some(e=>Math.abs(i*1000/fps-e.time_ms)<=67));}
export function measure(data,rows){
 const ev=normalizeEvents(rows), f=data.frames, ix=data.landmarkIndices||indices, aspect=data.metadata?.aspect;
 if(!finite(aspect)||aspect<=0||!Array.isArray(f)||f.length<5||f.some((x,i)=>!finite(x.t)||(i&&x.t<=f[i-1].t)))throw Error('Invalid pose timeline');
 const get=(x,j)=>{let q=x.p?.[ix.indexOf(j)];return q&&q[3]>=.55&&finite(q[0])&&finite(q[1])?[q[0]*aspect,q[1]]:null};
 const mid=(a,b)=>a&&b?[(a[0]+b[0])/2,(a[1]+b[1])/2]:null;
 const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
 const samples=f.map(x=>{let l=get(x,11),r=get(x,12),lh=get(x,23),rh=get(x,24),s=mid(l,r),h=mid(lh,rh),head=get(x,0);
 return {t:x.t,s,h,head,scale:s&&h?dist(s,h):null,tilt:s&&h?Math.atan2(s[0]-h[0],h[1]-s[1])*180/Math.PI:null}});
 const window=(t)=>samples.filter(x=>Math.abs(x.t-t)<=67);
 const value=(a,k,j)=>med(a.map(x=>j===undefined?x[k]:x[k]?.[j]));
 const addr=window(ev[0].time_ms), scale=value(addr,'scale'), validScale=finite(scale)&&scale>.035&&addr.filter(x=>finite(x.scale)).length>=2;
 const refH=value(addr,'h',0),refHead=value(addr,'head',0),refTilt=value(addr,'tilt');
 const shift=(x,y)=>validScale&&finite(x)&&finite(y)?rnd(100*(x-y)/scale):null;
 const phases=ev.map(e=>{let a=window(e.time_ms);const enough=k=>a.filter(x=>k==='tilt'?finite(x[k]):x[k]!==null).length>=2;
 const nearest=samples.reduce((m,x)=>Math.min(m,Math.abs(x.t-e.time_ms)),Infinity);
 const reliable=nearest<=50;
 return {...e,samples:a.length,nearestMs:rnd(nearest),headShift:reliable&&enough('head')?shift(value(a,'head',0),refHead):null,hipShift:reliable&&enough('h')?shift(value(a,'h',0),refH):null,tiltChange:reliable&&enough('tilt')&&finite(refTilt)?rnd(value(a,'tilt')-refTilt):null,tilt:reliable&&enough('tilt')?rnd(value(a,'tilt')):null}});
 const sparse=data.metadata?.coverageMode==='phase-windows';
 const active=sparse?samples:samples.filter(x=>x.t>=ev[0].time_ms&&x.t<=ev[6].time_ms);
 const maxGap=active.slice(1).reduce((m,x,i)=>Math.max(m,x.t-active[i].t),0);
 const coverage=active.length?active.filter(x=>x.s&&x.h&&x.head).length/active.length:0;
 const down=ev[5].time_ms-ev[3].time_ms;
 const activeRaw=sparse?f:f.filter(x=>x.t>=ev[0].time_ms&&x.t<=ev[6].time_ms);
 const step=1000/(data.metadata?.requestedFps||30), pairs=activeRaw.slice(1).map((x,i)=>[activeRaw[i],x]).filter(([a,b])=>b.t-a.t<=step*1.1);
 const duplicateFraction=pairs.length?pairs.filter(([a,b])=>a.p&&b.p&&JSON.stringify(a.p)===JSON.stringify(b.p)).length/pairs.length:0;
 const allWindows=phases.every(x=>x.headShift!==null&&x.hipShift!==null&&x.tiltChange!==null);
 const finishGap=ev[7].time_ms-ev[5].time_ms;
 const plausible=down>=100&&down<=900&&ev[5].score>=.15&&ev[3].score>=.15&&duplicateFraction<=.1&&finishGap>=200;
 return {phases,angle:data.metadata?.angle,scale:rnd(scale*1000),coverage:rnd(coverage*100),duplicateFraction:rnd(duplicateFraction*100),finishGapMs:rnd(finishGap),coverageMode:sparse?'phase-windows':'full-timeline',maxGap:sparse?null:rnd(maxGap),downMs:rnd(down),timingStatus:plausible?'candidate':'review required',addressScore:ev[0].score,quality:validScale&&coverage>=.8&&(sparse?allWindows:maxGap<=100)&&duplicateFraction<=.1?(sparse?'usable phase-window 2D samples':'usable 2D samples'):'limited 2D samples'};
}
export function cropFromPose(data){
 const ix=data.landmarkIndices||indices, points=[];
 for(const x of data.frames){for(const i of [0,11,12,15,16,23,24,27,28]){const q=x.p?.[ix.indexOf(i)];if(q&&q[3]>=.6&&finite(q[0])&&finite(q[1]))points.push(q)}}
 if(points.length<40)return [0,0,1,1];
 const q=(k,p)=>{let a=points.map(x=>x[k]).sort((a,b)=>a-b);return a[Math.floor(p*(a.length-1))]};
 const l=q(0,.01),r=q(0,.99),t=q(1,.01),b=q(1,.99),h=b-t,w=r-l;
 // Generous club clearance; retain full frame if crop is small or uncertain.
 const x0=Math.max(0,l-Math.max(.12,.7*w)),x1=Math.min(1,r+Math.max(.12,.7*w));
 const y0=Math.max(0,t-.65*h),y1=Math.min(1,b+.15*h);
 return x1-x0>.35&&y1-y0>.4?[x0,y0,x1,y1]:[0,0,1,1];
}
