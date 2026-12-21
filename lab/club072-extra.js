// Only one verified session is retained. All acquire/discard calls must be serialized by the caller.
export function createClubSessionCache(open){
 let current=null;
 return {
  async discard(){const old=current;current=null;if(old)await old.session.release()},
  async acquire(ort,file,provider){
   if(current&&current.file===file&&current.provider===provider)return {session:current.session,warm:true,completed:current.completed};
   await this.discard();
   const session=await open(ort,file,provider);
   current={session,file,provider,completed:0};
   return {session,warm:false,completed:0};
  },
  complete(session){if(current?.session===session)current.completed++},
  get active(){return !!current}
 };
}
// Experimental 2D proxy: line between grip-region and clubhead-region centres.
// Never interpret a bounding box diagonal as a measured shaft.
export function clubGeometry(boxes,width,height){
 const fail=reason=>({status:'withheld',reason,angleDeg:null});
 if(!Array.isArray(boxes)||!(width>0&&height>0))return fail('invalid input');
 const selected=[0,1,2].map(k=>boxes.filter(b=>b.class===k&&b.score>=.5&&Array.isArray(b.xyxy)&&b.xyxy.length===4&&b.xyxy.every(Number.isFinite)&&b.xyxy[0]>=0&&b.xyxy[1]>=0&&b.xyxy[2]<=width&&b.xyxy[3]<=height&&b.xyxy[2]>b.xyxy[0]&&b.xyxy[3]>b.xyxy[1]));
 if(selected.some(x=>x.length===0))return fail('missing detection above 0.50');
 if(selected.some(x=>x.length!==1))return fail('ambiguous detections');
 const [s,h,g]=selected.map(x=>x[0].xyxy);
 const center=b=>[(b[0]+b[2])/2,(b[1]+b[3])/2],radius=b=>Math.hypot(b[2]-b[0],b[3]-b[1])/2;
 const p=center(g),q=center(h),dx=q[0]-p[0],dy=q[1]-p[1],L=Math.hypot(dx,dy);
 const err=radius(g)+radius(h);
 if(L<Math.max(30,.06*height)||err>=L)return fail('foreshortened or poorly localized endpoints');
 // Slab intersection with shaft box on the interior segment. This rejects disconnected boxes,
 // but does not prove that the line follows the visible shaft.
 let lo=0,hi=1;
 for(let k=0;k<2;k++){
  const delta=q[k]-p[k];
  if(Math.abs(delta)<1e-9){if(p[k]<s[k]||p[k]>s[k+2])return fail('endpoint line misses shaft box');continue}
  const a=(s[k]-p[k])/delta,b=(s[k+2]-p[k])/delta;
  lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
 }
 const overlap=Math.max(0,hi-lo);
 if(overlap<.5)return fail('insufficient line overlap with shaft box');
 const half=Math.asin(err/L)*180/Math.PI;
 if(half>20)return fail('box-centre angle too uncertain');
 // Vertical/horizontal image coordinates, undirected axis in [0,180).
 const angle=(Math.atan2(-dy,dx)*180/Math.PI+360)%180;
 return {status:'candidate',method:'grip-to-head box-centre axis, not pixel-fitted shaft',angleDeg:angle,boxEndpointHalfRangeDeg:half,endpoints:[p,q],shaftBoxOverlap:overlap,projectedLengthPx:L};
}
