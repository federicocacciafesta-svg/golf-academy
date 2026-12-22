// Display the actual image retained during inference, never the result of a second seek.
const palette = {linked:'#5ce4c2',isolated:'#f4c368',missing:'#869891',temporal:'#bba4ff'};
const method = {grip:'Grip anchor',head:'Clubhead anchor',partial:'Partial shaft',temporal:'Temporal recovery'};
const colour = r => palette[r.observation?.mode==='temporal'?'temporal':r.state];

export function inspect(host, result, pictures, initialFrame, references = new Map()) {
  const {rows,counts,segments,width,height}=result;
  host.innerHTML=`
    <div class="numbers">
      <div><b data-key="linked"></b>Linked frames</div>
      <div><b data-key="isolated"></b>Isolated fits</div>
      <div><b data-key="missing"></b>No line</div>
    </div>
    <div class="scope">
      <canvas class="still" aria-label="Analysed frame with optional line and detector boxes"></canvas>
      <div class="control">
        <p class="eyebrow time"></p>
        <div class="reading"></div>
        <p class="description"></p>
        <p class="sub muted"></p>
        <canvas class="plot" aria-label="Image-plane angle in degrees over time. Gaps are unmeasured."></canvas>
        <input aria-label="Frame" class="scrub" type="range" min="0" value="0" step="1">
        <div class="row arrows"><button type="button" class="prev">← Back</button>
          <button type="button" class="play">Play ¼×</button><button type="button" class="next">Next →</button></div>
        <div class="row"><label><input class="lines" type="checkbox" checked> Shaft</label>
          <label><input class="boxes" type="checkbox"> Boxes</label>
          <label class="reference"><input class="refs" type="checkbox"> Reference</label>
        </div>
        <div class="row jumps"></div>
      </div>
    </div>
    <p class="muted note"></p>
    <div class="windowList"></div>`;
  const el=sel=>host.querySelector(sel);
  el('.reference').hidden=!references.size;
  if (result.nominal) el('.play').hidden=true;
  host.querySelectorAll('[data-key]').forEach(x=>x.textContent=counts[x.dataset.key]);
  el('.note').textContent=segments.length+' segments of 3+ consecutive frames. '+counts.recoveries+
    ' temporal recoveries included. Teal = linked, amber = isolated, lilac = recovered. '+
    'Angle from horizontal, counterclockwise, modulo 180°. Ends mark the fitted image segment.';
  const plot=el('.plot'),canvas=el('.still'),slide=el('.scrub');
  const g=plot.getContext('2d'), ctx=canvas.getContext('2d');
  slide.max=rows.length-1;
  let index=0, serial=0, timer=null, active=true;
  const start=rows[0].timeMs,end=rows.at(-1).timeMs;
  const x=r=>70+(r.timeMs-start)/Math.max(1,end-start)*695;
  const y=r=>208-r.observation.angleDeg;
  plot.width=780;plot.height=244;
  function graph(){
    g.clearRect(0,0,780,244);g.font='20px system-ui';g.textAlign='right';
    for (const a of [0,90,180]){
      g.fillStyle='#9fbab0';g.fillText(a+'°',55,215-a);
      g.fillStyle='#38564c';g.fillRect(70,208-a,695,1);
    }
    for (let i=0;i<rows.length;i++){
      const r=rows[i],p=rows[i-1];
      if (!r.observation) continue;
      if(r.trackId && p?.trackId===r.trackId && Math.abs(p.observation.angleDeg-r.observation.angleDeg)<90){
        g.strokeStyle=palette.linked;g.lineWidth=3;g.beginPath();g.moveTo(x(p),y(p));g.lineTo(x(r),y(r));g.stroke();
      }
      g.fillStyle=colour(r);g.beginPath();g.arc(x(r),y(r),r.state==='isolated'?5:4,0,2*Math.PI);g.fill();
    }
    g.fillStyle='#fff9e6';g.fillRect(x(rows[index])-1,12,2,208);
    g.textAlign='left';g.fillText((start/1000).toFixed(2)+' s',70,240);
    g.textAlign='right';g.fillText((end/1000).toFixed(2)+' s',765,240);
  }
  function show(i) {
    index=Math.max(0,Math.min(rows.length-1,i));
    const r=rows[index],s=r.observation,token=++serial;
    const label=(r.labels||[]).join(' / ') || (r.near||[]).map(n=>n.event+' '+(n.offsetUs>0?'+':'')+
      Math.round(n.offsetUs/1000)+' ms').join(' · ');
    el('.time').textContent='Frame '+r.frame+'  /  '+(r.timeMs/1000).toFixed(3)+' s'+
      (r.sourceTimestampUs===null?' · nominal':'')+(label?' · '+label:'');
    el('.reading').textContent=s?s.angleDeg+'°':'—';
    el('.reading').style.color=colour(r);
    el('.description').textContent=s?method[s.mode]+' · '+(r.trackId?'Segment '+r.trackId:'Isolated fit'):'No supported line';
    const ref=references.get(r.frame);
    el('.sub').textContent=(s?Math.round(s.lengthPx)+' px · '+Math.round(s.coverage*100)+'% ridge support':
      r.shaft.reason)+(ref?' · '+ref.visibility.replaceAll('_',' '):'');
    slide.value=index;
    el('.prev').disabled=index===0;el('.next').disabled=index===rows.length-1;
    graph();
    const img=new Image();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    img.onload=()=>{
      if(!active||token!==serial)return;
      canvas.width=img.width;canvas.height=img.height;
      ctx.drawImage(img,0,0);
      const sx=img.width/width,sy=img.height/height;
      ctx.lineWidth=2;
      if(el('.boxes').checked) for(const b of r.boxes) {
        if(b.score<.5)continue;
        const [x,y,u,v]=b.xyxy;
        ctx.strokeStyle=['#ffd54f','#60ff9e','#72d9ff'][b.class];
        ctx.strokeRect(x*sx,y*sy,(u-x)*sx,(v-y)*sy);
      }
      function line([[x,y],[u,v]],color,dash){
        ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.beginPath();
        ctx.moveTo(x*sx,y*sy);ctx.lineTo(u*sx,v*sy);ctx.stroke();
        ctx.fillStyle=color;
        for(const [a,b] of [[x,y],[u,v]]){ctx.beginPath();ctx.arc(a*sx,b*sy,3,0,2*Math.PI);ctx.fill();}
      }
      if(s&&el('.lines').checked) line(s.endpoints,colour(r),r.trackId?[]:[5,3]);
      if(ref?.points?.length===2&&el('.refs').checked)line(ref.points,'#ff6690',[3,3]);
    };
    img.onerror=()=>{if(active&&token===serial)el('.sub').textContent='Preview unavailable';};
    img.src=pictures[index];
  }
  function stop(){
    clearTimeout(timer);timer=null;el('.play').textContent='Play ¼×';
  }
  function go(i){stop();show(i);}
  function tick(){
    if(!active||index>=rows.length-1){stop();return;}
    timer=setTimeout(()=>{show(index+1);tick();},4*(rows[index+1].timeMs-rows[index].timeMs));
  }
  el('.play').onclick=()=>{
    if(timer){stop();return;}
    if(index>=rows.length-1)show(0);
    el('.play').textContent='Pause';tick();
  };
  slide.oninput=()=>go(Number(slide.value));
  plot.onclick=e=>{
    const rect=plot.getBoundingClientRect(),pos=(e.clientX-rect.left)*780/rect.width;
    go(rows.reduce((k,r,j)=>Math.abs(x(r)-pos)<Math.abs(x(rows[k])-pos)?j:k,0));
  };
  el('.prev').onclick=()=>go(index-1);el('.next').onclick=()=>go(index+1);
  for(const k of ['.boxes','.lines','.refs'])el(k).onchange=()=>show(index);
  const jump=(parent,text,i)=>{
    const b=document.createElement('button');b.type='button';b.textContent=text;
    b.onclick=()=>go(i);parent.append(b);
  };
  rows.forEach((r,i)=>{
    if(r.labels?.length) jump(el('.jumps'),r.labels.join(' / '),i);
  });
  for (const event of result.windows||[]){
    if (!event.atPhase || (!event.nearby.length && event.atPhase.angleDeg!==null))continue;
    const block=document.createElement('div');block.className='row';
    jump(block,event.event+' · '+(event.atPhase.angleDeg===null?'—':event.atPhase.angleDeg+'°'),
      rows.findIndex(r=>r.frame===event.atPhase.frame));
    for (const near of event.nearby) jump(block,(near.offsetFromSampleMs>0?'+':'')+
        Math.round(near.offsetFromSampleMs)+' ms · '+near.angleDeg+'°',rows.findIndex(r=>r.frame===near.frame));
    el('.windowList').append(block);
  }
  show(Math.max(0,rows.findIndex(r=>r.frame===initialFrame)));
  return ()=>{active=false;stop();host.replaceChildren();};
}
