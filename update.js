(() => {
'use strict';
const BUILD='0.3.2', base=new URL('./',location.href);
const button=document.getElementById('refresh'), label=document.getElementById('updateStatus');
let checking=false, available=null, lastCheck=0, registration=null;
const active=()=>!document.getElementById('stop').disabled;
const results=()=>document.getElementById('results').childElementCount>0;
const message=t=>{label.textContent=t;};
function newer(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++){if(x[i]!==y[i])return x[i]>y[i]}return false}
function reload(version,manual){if(active()){message('Update '+version+' available. End your session first.');return}if(results()&&(!manual||!window.confirm('Reload now? Temporary replay frames will be cleared. Saved measurements are kept.'))){message('Update '+version+' available. Install after reviewing your session.');return}const key='golf-last-update-attempt';let previous=null;try{previous=JSON.parse(sessionStorage.getItem(key)||'null')}catch{}if(!manual&&previous?.version===version&&Date.now()-previous.at<60000){message('Update '+version+' is being published. Tap Check for updates to retry.');return}try{sessionStorage.setItem(key,JSON.stringify({version,at:Date.now()}))}catch{}const u=new URL(base);u.searchParams.set('release',version);u.searchParams.set('refresh',String(Date.now()));message('Opening version '+version+'…');location.replace(u.href)}
async function check(manual=false){if(checking||(!manual&&Date.now()-lastCheck<8000))return;checking=true;lastCheck=Date.now();button.disabled=true;if(manual)message('Checking for updates…');try{const u=new URL('version.json',base);u.searchParams.set('t',String(Date.now()));const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),8000);let release;try{const response=await fetch(u,{cache:'no-store',signal:controller.signal});if(!response.ok)throw Error('Release unavailable');release=await response.json()}finally{clearTimeout(timer)}if(typeof release.version!=='string'||!/^\d+\.\d+\.\d+$/.test(release.version))throw Error('Invalid release marker');available=newer(release.version,BUILD)?release.version:null;if(available){message('Update '+available+' available.');button.textContent='Install update '+available;if(!active()&&(!results()||manual))reload(available,manual)}else{message('Version '+BUILD+' is up to date.');button.textContent='Check for updates'}}catch{message('Version '+BUILD+' · Could not check online. Tap to retry.');button.textContent='Check for updates'}finally{checking=false;button.disabled=false;if(registration)registration.update().catch(()=>{})}}
button.addEventListener('click',()=>check(true));
window.addEventListener('pageshow',()=>check());
window.addEventListener('focus',()=>check());
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')check()});
if('serviceWorker'in navigator){navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>{registration=reg;reg.update().catch(()=>{})}).catch(()=>{})}
check();
setInterval(()=>{if(document.visibilityState==='visible'&&!active())check()},60000);
})();