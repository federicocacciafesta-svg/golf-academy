// Score a shaft-reference-EF-01 export against same-resolution, source-frame 0.8 JSON files.
// Run: node lab/tests08/reference.mjs labels.json result1.json result2.json ...
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {axisDistance,axisOf} from '../shaft08.js';
import {VERSION} from '../track08.js';

export function evaluate(reference,analyses) {
  const {schema,width,height,labels}=reference.references??reference;
  if(schema!=='shaft-reference-EF-01'||!(width>0&&height>0)||!Array.isArray(labels)||!labels.length)
    throw Error('Invalid reference');
  const clips=new Map(), seen=new Set(), details=[];
  for(const analysis of analyses) {
    const club=analysis.club||analysis;
    const id=club.name?.replace(/\.[^.]+$/,'').replace(/_30fps$/,'');
    if(!id||clips.has(id)||club.schema!==VERSION||club.mode!=='all-source-frames'||club.nominal!==false||
        club.width!==width||club.height!==height||!club.rows?.length) throw Error('Duplicate or mismatched clip '+id);
    if (club.rows.some((r,i)=>r.frame!==i || !Number.isSafeInteger(r.sourceTimestampUs) ||
        Math.abs(r.sourceTimestampUs-i*1e6/30)>2)) throw Error('Expected the original 30 fps clips');
    clips.set(id,club.rows);
  }
  for(const l of labels) {
    const {clip,frame,visibility,points}=l, key=clip+'_'+frame;
    if(!Number.isInteger(frame)||seen.has(key)||!clips.get(clip)?.[frame])throw Error('Missing or duplicate '+key);
    seen.add(key);
    const row=clips.get(clip)[frame],fit=row.observation;
    if(!['missing','linked','isolated'].includes(row.state) || (row.state==='missing')!==(fit===null) ||
       (fit!==null && (fit?.status!=='candidate'||!Number.isFinite(fit.angleDeg)||fit.angleDeg<0||fit.angleDeg>=180)))
      throw Error('Invalid observation '+key);
    if(!['long_visible','short_or_uncertain','not_resolvable'].includes(visibility)||
      !Array.isArray(points)||points.length>2||points.some(p=>!Array.isArray(p)||p.length!==2||
        !p.every(Number.isFinite)||p[0]<0||p[0]>=width||p[1]<0||p[1]>=height)||
      (visibility==='not_resolvable'&&points.length))throw Error('Invalid annotation '+key);
    const item={clip,frame,visibility,estimateDeg:fit?.angleDeg??null,state:row.state,
      method:fit?.mode??null,referenceDeg:null,differenceDeg:null,meanLineOffsetPx:null};
    if(visibility==='long_visible'){
      if(points.length!==2||Math.hypot(points[0][0]-points[1][0],points[0][1]-points[1][1])<40)
        throw Error('Reference shorter than 40 px or incomplete '+key);
      item.referenceDeg=axisOf(...points);
      if(fit) {
        const [[x,y],[u,v]]=fit.endpoints;
        const length=Math.hypot(u-x,v-y);
        if(!Number.isFinite(length)||!(length>0)||axisDistance(axisOf([x,y],[u,v]),fit.angleDeg)>1e-4)
          throw Error('Invalid fit '+key);
        item.differenceDeg=axisDistance(item.referenceDeg,fit.angleDeg);
        const offset=([a,b])=>Math.abs((a-x)*(v-y)-(b-y)*(u-x))/length;
        item.meanLineOffsetPx=(offset(points[0])+offset(points[1]))/2;
      }
    }
    details.push(item);
  }
  const strata={};
  for(const type of ['long_visible','short_or_uncertain','not_resolvable']){
    const grp=details.filter(l=>l.visibility===type);
    strata[type]={labelled:grp.length,candidates:grp.filter(l=>l.estimateDeg!==null).length,
      linked:grp.filter(l=>l.state==='linked').length};
  }
  const compared=details.filter(l=>l.differenceDeg!==null);
  const mean=k=>compared.length?compared.reduce((s,x)=>s+x[k],0)/compared.length:null;
  return {strata,matched:compared.length,meanAbsoluteDifferenceDeg:mean('differenceDeg'),
    maxDifferenceDeg:compared.length?Math.max(...compared.map(l=>l.differenceDeg)):null,
    meanLineOffsetPx:mean('meanLineOffsetPx'),details};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [ref,...analyses]=process.argv.slice(2).map(p=>JSON.parse(readFileSync(p,'utf8')));
  console.log(JSON.stringify(evaluate(ref,analyses),null,2));
}
