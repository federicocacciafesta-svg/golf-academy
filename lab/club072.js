// Club detector adapter for the privately supplied, benchmarked SwingTrace 416 model.
export const classes=['Shaft','Clubhead','Grip'];
const size=416;
const hash='ad9ab758ea0cac08af201ddf0067ead6e1a3bb9c2bb47b19a7344d89e0085062';
export function letterbox(w,h){
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)throw Error('Invalid image dimensions');
 const ratio=size/Math.max(w,h),nw=Math.round(w*ratio),nh=Math.round(h*ratio);
 return {ratio,nw,nh,left:Math.floor((size-nw)/2),top:Math.floor((size-nh)/2),w,h};
}
function iou(a,b){
 const w=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0])),h=Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
 const inter=w*h,union=(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-inter;
 return union>0?inter/union:0;
}
export function postprocess(data,dims,lb){
 if(dims.length!==3||dims[0]!==1||dims[1]!==7||dims[2]!==3549||data.length!==7*3549)throw Error('Unexpected detector output shape');
 const n=dims[2],raw=[];
 for(let i=0;i<n;i++){
 let k=0,score=data[4*n+i];for(let j=1;j<3;j++){if(data[(4+j)*n+i]>score){score=data[(4+j)*n+i];k=j}}
 if(!Number.isFinite(score)||score<.25||score>1)continue;
 const x=data[i],y=data[n+i],w=data[2*n+i],h=data[3*n+i];
 if(![x,y,w,h].every(Number.isFinite)||w<=0||h<=0)continue;
 raw.push({class:k,score,xyxy:[x-w/2,y-h/2,x+w/2,y+h/2]});
 }
 raw.sort((a,b)=>b.score-a.score);const kept=[];
 for(const a of raw){if(kept.some(b=>a.class===b.class&&iou(a.xyxy,b.xyxy)>.7))continue;kept.push(a);if(kept.length===300)break}
 const clip=(v,max)=>Math.max(0,Math.min(max,v));
 return kept.map(a=>({...a,xyxy:a.xyxy.map((v,i)=>clip((v-(i%2?lb.top:lb.left))/lb.ratio,i%2?lb.h:lb.w))})).filter(a=>a.xyxy[2]>a.xyxy[0]&&a.xyxy[3]>a.xyxy[1]);
}
export function planClubFrames(events,n){
 if(!Array.isArray(events)||events.length!==8||!Number.isInteger(n)||n<8)throw Error('Eight ordered phases required');
 const frames=events.map(e=>Math.round(e.time_ms*30/1000));
 if(frames.some((f,i)=>!Number.isInteger(f)||f<0||f>=n||(i&&f<=frames[i-1])))throw Error('Invalid phase frame indices');
 const map=new Map();frames.forEach((f,i)=>map.set(f,[events[i].event]));
 for(const delta of [-1,1]){const f=frames[5]+delta;if(f>=0&&f<n)map.set(f,[...(map.get(f)||[]),delta<0?'Impact -1 frame':'Impact +1 frame'])}
 return [...map].sort((a,b)=>a[0]-b[0]).map(([frame,labels])=>({frame,labels}));
}
export async function openClub(ort,file,provider='wasm'){
 if(!['wasm','webgpu'].includes(provider))throw Error('Invalid provider');
 if(!file||file.size!==80286246)throw Error('Select the benchmarked club_416.onnx file');
 if(!globalThis.crypto?.subtle)throw Error('Secure context required for model verification');
 const bytes=await file.arrayBuffer();
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(digest!==hash)throw Error('Club model checksum differs from benchmark');
 const session=await ort.InferenceSession.create(bytes,{executionProviders:[provider]});
 if(session.inputNames.length!==1||session.inputNames[0]!=='images'||session.outputNames.length!==1||session.outputNames[0]!=='output0'){await session.release();throw Error('Unexpected model signature')}
 return session;
}
export async function detectClub(ort,session,image,detail={}){
 const t0=performance.now();
 const lb=letterbox(image.width,image.height);
 const c=document.createElement('canvas');c.width=c.height=size;const ctx=c.getContext('2d',{willReadFrequently:true});
 ctx.fillStyle='rgb(114,114,114)';ctx.fillRect(0,0,size,size);ctx.drawImage(image,lb.left,lb.top,lb.nw,lb.nh);
 const rgba=ctx.getImageData(0,0,size,size).data,n=size*size,buf=new Float32Array(3*n);
 for(let k=0;k<3;k++)for(let i=0;i<n;i++)buf[k*n+i]=rgba[i*4+k]/255;
 const input=new ort.Tensor('float32',buf,[1,3,size,size]);let out;
 detail.prepareMs=performance.now()-t0;const t1=performance.now();
 try{out=await session.run({images:input});detail.runMs=performance.now()-t1;const t2=performance.now();const boxes=postprocess(out.output0.data,out.output0.dims,lb);detail.postprocessMs=performance.now()-t2;return boxes}
 finally{input.dispose();if(out)for(const t of Object.values(out))t.dispose()}
}
export function clubThumbnail(image,boxes,geometry=null){
 const c=document.createElement('canvas'),s=Math.min(1,640/Math.max(image.width,image.height));c.width=Math.round(image.width*s);c.height=Math.round(image.height*s);
 const ctx=c.getContext('2d');ctx.drawImage(image,0,0,c.width,c.height);ctx.lineWidth=2;ctx.font='12px system-ui';
 for(const b of boxes.filter(b=>b.score>=.5)){
 const [x,y,x2,y2]=b.xyxy.map((v,i)=>v*(i%2?c.height/image.height:c.width/image.width));
 ctx.strokeStyle=['#ffd54f','#60ff9e','#72d9ff'][b.class];ctx.strokeRect(x,y,x2-x,y2-y);
 const label=classes[b.class]+' '+Math.round(b.score*100)+'%';const tw=ctx.measureText(label).width+8,ty=Math.max(14,y);
 ctx.fillStyle='#101010';ctx.fillRect(x,ty-14,tw,15);ctx.fillStyle=ctx.strokeStyle;ctx.fillText(label,x+3,ty-2);
 }
 if(geometry?.status==='candidate'){const [p,q]=geometry.endpoints;ctx.strokeStyle='#ffffff';ctx.lineWidth=2;ctx.setLineDash([6,5]);ctx.beginPath();ctx.moveTo(p[0]*c.width/image.width,p[1]*c.height/image.height);ctx.lineTo(q[0]*c.width/image.width,q[1]*c.height/image.height);ctx.stroke();ctx.setLineDash([])}
 return c.toDataURL('image/jpeg',.88);
}
