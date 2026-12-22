// 0.8 controller derived from the isolated 0.7.2 lab. No shared source files are modified.
import { demuxer, openTimeline, readFrames } from './video08.js';
import { observe, linkShaft, planFrames, phaseWindows, VERSION } from './track08.js';
import { luma } from './shaft08.js';
import { inspect } from './inspect08.js';
let clearViewer=null;
let cameraStarting=false;
import {
  createClubSessionCache,
  clubGeometry
} from './club072-extra.js';
import {
  openClub,
  detectClub
} from './club072.js';
import {
  indices,
  pack,
  decode,
  normalizeEvents,
  cropFromPose,
  phaseSampleIndices,
  assess,
  decodeTemporal,
  phaseQuality
} from './engine06.js';
import {
  decodeVideo,
  selectGrid
} from './video06.js';
const $ = id => document.getElementById(id),
  v = $('video'),
  status = t => $('status').textContent = t;
let stream = null,
  rec = null,
  chunks = [],
  timer = null,
  started = 0,
  recordDuration = 0,
  clipURL = null,
  poseData = null,
  phaseData = null,
  imported = [],
  name = '',
  busy = false,
  model = null,
  report = null,
  recordSettings = null,
  storedModels = null,
  processing = {},
  sourceBlob = null,
  cache = null,
  sessions = null;
let clubData = null,
  taskDiagnostics = null;
const clubCache = createClubSessionCache(openClub);
const clock = () => performance.now();
const elapsed = t => Math.round((clock() - t) * 100) / 100;

function browserInfo() {
  return {
    gpuAPI: !!navigator.gpu,
    isolated: globalThis.crossOriginIsolated === true,
    logicalCores: navigator.hardwareConcurrency || null,
    wasmThreads: globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1,
    visibility: document.visibilityState
  };
}
$('deviceInfo').textContent = JSON.stringify(browserInfo());
document.addEventListener('visibilitychange', () => {
  if (busy && taskDiagnostics) taskDiagnostics.visibilityEvents.push({
    ms: elapsed(taskDiagnostics.start),
    state: document.visibilityState
  })
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

function clearClub() {
  clearViewer?.();
  clearViewer=null;
  clubData = null;
  delete processing.clubAttempt;
  $('clubResults').replaceChildren();
  $('clubStatus').textContent = 'No club analysis for this swing.'
}

function clearAnalysis() {
  clearClub();
  cache = null;
  poseData = null;
  phaseData = null;
  report = null;
  processing = {};
  render()
}

function release() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (stream) stream.getTracks().forEach(x => x.stop());
  stream = null;
  v.srcObject = null;
  $('record').disabled = true;
  $('stop').disabled = true;
  $('close').disabled = true
}

function loadBlob(blob, n, duration = 0) {
  sourceBlob = blob;
  release();
  v.pause();
  if (clipURL) URL.revokeObjectURL(clipURL);
  clipURL = URL.createObjectURL(blob);
  name = n;
  recordDuration = duration;
  v.src = clipURL;
  v.controls = true;
  v.load();
  clearAnalysis();
  status('Video loaded: ' + n)
}
$('open').onclick = async () => {
  if (busy || cameraStarting || rec?.state === 'recording') return;
  cameraStarting=true;
  $('open').disabled=$('videoFile').disabled=true;
  try {
    release();
    recordSettings = null;
    clearAnalysis();
    if (clipURL) URL.revokeObjectURL(clipURL);
    sourceBlob=null;clipURL=null;name='';
    v.removeAttribute('src');
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: {
          ideal: $('camera').value
        },
        frameRate: {
          ideal: Number($('fps').value)
        },
        width: {
          ideal: 1280
        },
        height: {
          ideal: 720
        }
      },
      audio: false
    });
    recordSettings = stream.getVideoTracks()[0].getSettings();
    v.srcObject = stream;
    v.controls = false;
    await v.play();
    $('cameraStatus').textContent = 'Camera settings: ' + (recordSettings.width || '?') + ' × ' + (recordSettings
      .height || '?') + ' · ' + (recordSettings.frameRate || 'unknown') + ' fps negotiated (not measured).';
    $('record').disabled = false;
    $('close').disabled = false
  } catch (e) {
    release();
    status('Camera failed: ' + e.message)
  } finally {
    cameraStarting=false;
    $('open').disabled=$('videoFile').disabled=false;
  }
};
$('close').onclick = () => {
  if (rec?.state === 'recording') return;
  release();
  $('cameraStatus').textContent = 'Camera closed.'
};
$('record').onclick = () => {
  try {
    if (!stream || busy) return;
    chunks = [];
    let mime = ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'].find(x => MediaRecorder.isTypeSupported(x));
    rec = mime ? new MediaRecorder(stream, {
      mimeType: mime
    }) : new MediaRecorder(stream);
    rec.ondataavailable = e => {
      if (e.data.size) chunks.push(e.data)
    };
    rec.onerror = e => {
      status('Recording error: ' + (e.error?.message || 'unknown'));
      release()
    };
    rec.onstop = () => {
      const seconds = Math.min(12, (performance.now() - started) / 1000);
      let blob = new Blob(chunks, {
        type: rec.mimeType || 'video/mp4'
      });
      if (blob.size) loadBlob(blob, 'recorded-swing.' + (blob.type.includes('webm') ? 'webm' : 'mp4'), seconds);
      else release();
      $('cameraStatus').textContent = 'Recording ended. ' + (recordSettings?.frameRate || '?') +
        ' fps camera setting; encoded rate not verified.'
    };
    started = performance.now();
    rec.start();
    $('record').disabled = true;
    $('stop').disabled = false;
    $('close').disabled = true;
    timer = setTimeout(() => {
      if (rec.state === 'recording') rec.stop()
    }, 12000);
    status('Recording. Make one complete swing, then stop.')
  } catch (e) {
    status('Recording failed: ' + e.message)
  }
};
$('stop').onclick = () => {
  if (rec?.state === 'recording') rec.stop()
};
$('videoFile').onchange = () => {
  const f = $('videoFile').files[0];
  if (f && !busy && rec?.state !== 'recording') {
    recordSettings = null;
    loadBlob(f, f.name)
  }
};
async function ready() {
  if (!clipURL) throw Error('Load or record a clip first');
  for (let i = 0; i < 100 && v.readyState < 2; i++) await sleep(100);
  if (v.readyState < 2) throw Error('Video is not decodable');
  let d = Number.isFinite(v.duration) ? v.duration : recordDuration;
  if (!(d > 0 && d <= 12.1)) throw Error('Use one normal-speed clip no longer than 12 seconds');
  v.pause();
  return d
}
// Seek inside each requested frame interval rather than to a frame boundary. Actual decoded PTS still needs verification on each browser.
function sampleTime(i, fps, d) {
  return Math.min((i + .5) / fps, d - .001)
}
async function seek(t) {
  if (Math.abs(v.currentTime - t) < .0005 && v.readyState >= 2) return;
  await new Promise((resolve, reject) => {
    let timer;
    const clean = () => {
      clearTimeout(timer);
      v.removeEventListener('seeked', done);
      v.removeEventListener('error', fail)
    };
    const done = () => {
      clean();
      resolve()
    };
    const fail = () => {
      clean();
      reject(Error('Video seek failed'))
    };
    timer = setTimeout(fail, 4000);
    v.addEventListener('seeked', done, {
      once: true
    });
    v.addEventListener('error', fail, {
      once: true
    });
    v.currentTime = t
  })
}
async function task(fn) {
  if (busy || cameraStarting || stream || rec?.state === 'recording') {
    status('Finish camera recording or current analysis first.');
    return
  }
  busy = true;
  v.controls=false;
  taskDiagnostics = {
    start: clock(),
    environment: browserInfo(),
    visibilityEvents: [],
    error: null
  };
  for (const id of ['open', 'pose', 'phase', 'videoFile', 'poseFile', 'phaseFile', 'usePhase', 'cnn', 'rnn',
      'angle', 'sampleRate', 'framing', 'both', 'quick', 'remember', 'forget', 'clubModel', 'clubRun',
      'clubEnable', 'clubBackend', 'clubKeep', 'clubRelease', 'clubMode', 'export'
    ]) $(id).disabled = true;
  try {
    await fn()
  } catch (e) {
    taskDiagnostics.error = e.message;
    status('Analysis failed. ' + e.message)
  } finally {
    taskDiagnostics.wallMs = elapsed(taskDiagnostics.start);
    taskDiagnostics.endVisibility = document.visibilityState;
    busy = false;
    v.controls=true;
    for (const id of ['open', 'pose', 'phase', 'videoFile', 'poseFile', 'phaseFile', 'usePhase', 'cnn', 'rnn',
        'angle', 'sampleRate', 'framing', 'both', 'quick', 'remember', 'forget', 'clubModel', 'clubRun',
        'clubEnable', 'clubBackend', 'clubKeep', 'clubRelease', 'clubMode', 'export'
      ]) $(id).disabled = false
  }
}
async function loadPose() {
  if (model) return model;
  let mod;
  for (const base of ['https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21',
      'https://unpkg.com/@mediapipe/tasks-vision@0.10.21'
    ]) {
    try {
      let m = await import(base + (base.includes('unpkg') ? '/vision_bundle.mjs' : ''));
      mod = m.PoseLandmarker ? m : m.default;
      if (!mod?.PoseLandmarker) throw Error();
      let files = await mod.FilesetResolver.forVisionTasks(base + '/wasm');
      model = await mod.PoseLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'
        },
        runningMode: 'IMAGE',
        numPoses: 1
      });
      return model
    } catch (e) {
      model = null
    }
  }
  throw Error('Pose runtime unavailable')
}
async function prepareShared(targets = null) {
  const start = performance.now(),
    frames = new Map();
  let pixels = 0;
  try {
    if (!sourceBlob) throw Error('No source clip');
    const demux = await demuxer();
    if (!demux.createFile || !demux.DataStream) throw Error('MP4 module exports missing: ' + Object.keys(demux)
      .join(','));
    const info = await decodeVideo(sourceBlob, demux, (f, t) => {
      if (f.displayWidth !== v.videoWidth || f.displayHeight !== v.videoHeight) throw Error(
        'Orientation or size mismatch');
      if (targets && !targets.has(t)) return;
      const scale = targets ? 1 : 160 / Math.max(f.displayWidth, f.displayHeight);
      const w = Math.max(1, Math.floor(f.displayWidth * scale)),
        h = Math.max(1, Math.floor(f.displayHeight * scale));
      pixels += w * h * 4;
      if (pixels > 128 * 1024 * 1024) throw Error('Frame cache memory limit');
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(f, 0, 0, w, h);
      frames.set(t, c);
    });
    const grid = selectGrid(info.timestamps, 30).map(i => info.timestamps[i]);
    if (grid.length !== Math.ceil(v.duration * 30)) throw Error('Grid length mismatch');
    cache = {
      frames,
      grid,
      info
    };
    processing.decodeMs = (processing.decodeMs || 0) + Math.round(performance.now() - start);
    processing[targets ? 'poseCacheBytes' : 'phaseCacheBytes'] = pixels;
    processing.decodeMethod = 'WebCodecs';
  } catch (e) {
    cache = null;
    processing.decodeMethod = 'midpoint seek fallback';
    processing.decodeError = e.message;
    processing.decodeAttemptMs = Math.round(performance.now() - start)
  }
}
async function runPose(targeted = false) {
  poseData=null;render();
  let start = performance.now(),
    d = await ready(),
    fps = Number($('sampleRate').value);
  status('Loading pose model…');
  const poseLoadStart = clock();
  let m = await loadPose();
  const pp = processing.poseProfile = {
    loadMs: elapsed(poseLoadStart),
    samples: []
  };
  let frames = [],
    n = Math.ceil(d * fps),
    chosen = targeted ? phaseSampleIndices(phaseData.events, fps, n) : Array.from({
      length: n
    }, (_, i) => i);
  for (let j = 0; j < chosen.length; j++) {
    let i = chosen[j];
    let t = sampleTime(i, fps, d);
    let image = cache && fps === 30 ? cache.frames.get(cache.grid[i]) : null;
    const seekStart = clock();
    if (!image) await seek(t);
    const seekMs = elapsed(seekStart),
      detectStart = clock();
    let p = m.detect(image || v).landmarks[0] || null;
    frames.push(pack(p, i * 1000 / fps));
    const sample = {
      frame: i,
      seekMs,
      detectMs: elapsed(detectStart),
      direct: !!image
    };
    if (j % 8 === 0) {
      status('Body samples ' + (j + 1) + ' / ' + chosen.length);
      const y = clock();
      await sleep(0);
      sample.yieldMs = elapsed(y)
    }
    pp.samples.push(sample)
  }
  poseData = {
    schema: 4,
    metadata: {
      name,
      angle: $('angle').value,
      aspect: v.videoWidth / v.videoHeight,
      width: v.videoWidth,
      height: v.videoHeight,
      durationMs: d * 1000,
      sampling: cache && fps === 30 ? 'WebCodecs shared frames; nominal 30 fps grid' :
        'midpoint seek grid; nominal timestamps',
      requestedFps: fps,
      coverageMode: targeted ? 'phase-windows' : 'full-timeline',
      plannedSamples: chosen.length,
      fullGridSamples: n
    },
    landmarkIndices: indices,
    frames
  };
  let dup = frames.slice(1).filter((x, i) => x.p && frames[i].p && JSON.stringify(x.p) === JSON.stringify(frames[i]
    .p)).length;
  poseData.metadata.identicalAdjacentPoses = dup;
  processing.poseMs = Math.round(performance.now() - start);
  status('Pose analysis complete. ' + frames.filter(x => x.p).length + '/' + chosen.length + ' body samples; ' +
    dup + ' identical adjacent poses.');
  render()
}
$('pose').onclick = () => task(runPose);
const key = n => (n || '').replace(/^\d+_/, '').replace(/\.[^.]+$/, '').toLowerCase();
$('poseFile').onchange = async () => {
  try {
    let f = $('poseFile').files[0];
    if (!f) return;
    let d = JSON.parse(await f.text());
    if (!Array.isArray(d.frames) || !d.metadata) throw Error('Invalid pose JSON');
    if (name && key(name) !== key(d.metadata.name)) throw Error('Pose and video names differ');
    poseData = d;
    status('Pose imported: ' + d.metadata.name);
    render()
  } catch (e) {
    status(e.message)
  }
};
$('phaseFile').onchange = async () => {
  try {
    let f = $('phaseFile').files[0];
    if (!f) return;
    let d = JSON.parse(await f.text());
    imported = (d.results || []).filter(x => Array.isArray(x.events));
    if (!imported.length) throw Error('No phase records');
    $('clip').replaceChildren();
    imported.forEach((x, i) => {
      let o = document.createElement('option');
      o.value = i;
      o.textContent = x.name + (x.variant ? ' · ' + x.variant : '');
      $('clip').append(o)
    });
    let target = key(name || poseData?.metadata?.name);
    let i = imported.findIndex(x => key(x.name) === target);
    if (i >= 0) $('clip').value = i;
    $('clip').hidden = false;
    $('usePhase').hidden = false;
    status('Select the matching swing, then Use selected clip.')
  } catch (e) {
    status(e.message)
  }
};
$('usePhase').onclick = () => {
  try {
    clearClub();
    let x = imported[Number($('clip').value)];
    phaseData = {
      name: x.name,
      events: normalizeEvents(x.events),
      fps: x.fps,
      frames: x.frames,
      method: 'Imported SwingNet · ' + (x.variant || 'original')
    };
    status('Phase data selected: ' + x.name);
    render()
  } catch (e) {
    status(e.message)
  }
};
async function loadOrt() {
  if (!window.ort) await new Promise((resolve, reject) => {
    let s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort.webgpu.min.js';
    s.onload = resolve;
    s.onerror = () => reject(Error('Could not load ONNX runtime. Check the connection and try again.'));
    document.head.append(s)
  });
  ort.env.wasm.numThreads = browserInfo().wasmThreads;
  ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/';
  return ort
}
async function runPhase() {
  clearClub();
  phaseData=null;render();
  let startTime = performance.now(),
    d = await ready(),
    cf = $('cnn').files[0] || storedModels?.cnn,
    rf = $('rnn').files[0] || storedModels?.rnn;
  if (!cf || !rf) throw Error('Select both exported ONNX files, or import phase JSON');
  status('Loading local SwingNet models…');
  const runtimeStart = clock();
  let o = await loadOrt(),
    cnn = null,
    rnn = null;
  const profile = processing.phaseProfile = {
    runtimeLoadMs: elapsed(runtimeStart),
    batches: [],
    provider: 'wasm',
    wasmThreads: o.env.wasm.numThreads
  };
  try {
    const ts = performance.now();
    processing.warmModels = !!sessions && sessions.cf === cf && sessions.rf === rf;
    if (!processing.warmModels) {
      await releaseSessions();
      cnn = await o.InferenceSession.create(await cf.arrayBuffer(), {
        executionProviders: ['wasm']
      });
      try {
        rnn = await o.InferenceSession.create(await rf.arrayBuffer(), {
          executionProviders: ['wasm']
        })
      } catch (e) {
        await cnn.release();
        throw e
      }
      sessions = {
        cf,
        rf,
        cnn,
        rnn
      }
    } else({
      cnn,
      rnn
    } = sessions);
    processing.modelSetupMs = Math.round(performance.now() - ts);
    let n = Math.ceil(d * 30),
      features = new Float32Array(n * 1280),
      canvas = document.createElement('canvas');
    canvas.width = canvas.height = 160;
    let ctx = canvas.getContext('2d', {
      willReadFrequently: true
    });
    let mean = [.485, .456, .406],
      sd = [.229, .224, .225];
    if ($('framing').value==='crop' && (!poseData || key(poseData.metadata.name)!==key(name)))
      throw Error('Run body analysis on this clip before cropping');
    let roi = $('framing').value === 'crop' && poseData && key(poseData.metadata.name) === key(name) ? cropFromPose(
      poseData) : [0, 0, 1, 1];
    let sx = roi[0] * v.videoWidth,
      sy = roi[1] * v.videoHeight,
      sw = (roi[2] - roi[0]) * v.videoWidth,
      sh = (roi[3] - roi[1]) * v.videoHeight;
    let r = 160 / Math.max(sw, sh),
      w = Math.max(1, Math.floor(sw * r)),
      h = Math.max(1, Math.floor(sh * r));
    for (let start = 0; start < n; start += 8) {
      let count = Math.min(8, n - start),
        batch = new Float32Array(count * 3 * 160 * 160);
      const bp = {
        start,
        count,
        seekMs: 0,
        drawMs: 0,
        readbackMs: 0,
        normalizeMs: 0
      };
      const prepStart = clock();
      for (let j = 0; j < count; j++) {
        let image = cache?.frames.get(cache.grid[start + j]);
        if (!image) {
          const t = clock();
          await seek(sampleTime(start + j, 30, d));
          bp.seekMs += elapsed(t)
        }
        const drawStart = clock();
        ctx.fillStyle = 'rgb(124,116,104)';
        ctx.fillRect(0, 0, 160, 160);
        if (image) ctx.drawImage(image, Math.floor((160 - w) / 2), Math.floor((160 - h) / 2), w, h);
        else ctx.drawImage(v, sx, sy, sw, sh, Math.floor((160 - w) / 2), Math.floor((160 - h) / 2), w, h);
        bp.drawMs += elapsed(drawStart);
        const readStart = clock();
        let px = ctx.getImageData(0, 0, 160, 160).data;
        bp.readbackMs += elapsed(readStart);
        const normStart = clock();
        for (let c = 0; c < 3; c++)
          for (let i = 0; i < 25600; i++) batch[(j * 3 + c) * 25600 + i] = (px[i * 4 + c] / 255 - mean[c]) / sd[c];
        bp.normalizeMs += elapsed(normStart)
      }
      bp.prepareMs = elapsed(prepStart);
      const inferStart = clock();
      const input = new o.Tensor('float32', batch, [count, 3, 160, 160]);
      let out;
      try {
        out = await cnn.run({frames:input});
        if(out.features.data.length!==count*1280)throw Error('Unexpected CNN output');
        features.set(out.features.data, start * 1280);
      } finally {
        input.dispose();
        if(out)for(const tensor of Object.values(out))tensor.dispose();
      }
      bp.inferenceAndCopyMs = elapsed(inferStart);
      status('SwingNet frames ' + (start + count) + ' / ' + n);
      const yieldStart = clock();
      await sleep(0);
      bp.yieldMs = elapsed(yieldStart);
      bp.visibility = document.visibilityState;
      profile.batches.push(bp)
    }
    let a = new o.Tensor('float32', features, [1, n, 1280]),
      z = new o.Tensor('float32', new Float32Array(512), [2, 1, 256]);
    const rnnStart = clock();
    const p=[];
    let out;
    try {
      out=await rnn.run({features:a,h0:z,c0:z});
      profile.rnnMs=elapsed(rnnStart);
      const logits=out.logits.data;
      if(logits.length!==n*9 || !logits.every(Number.isFinite))throw Error('Unexpected SwingNet output');
      for(let i=0;i<n;i++){
        const row=Array.from(logits.slice(i*9,i*9+9)),max=Math.max(...row);
        const exps=row.map(x=>Math.exp(x-max)),sum=exps.reduce((a,b)=>a+b,0);
        p.push(exps.map(x=>x/sum));
      }
    } finally {
      a.dispose();z.dispose();
      if(out)for(const tensor of Object.values(out))tensor.dispose();
    }
    phaseData = {
      name,
      events: decodeTemporal(p, 30) || decode(p, 30),
      originalEvents: decode(p, 30),
      fps: 30,
      frames: n,
      method: 'Local SwingNet · ' + $('framing').value,
      roi,
      sampling: cache ? 'WebCodecs shared frames' : '30 fps midpoint seek grid',
      probabilities: p
    };
    processing.phaseMs = Math.round(performance.now() - startTime);
    const quality=assess(phaseData.events);
    phaseData.acceptance=quality;
    status(quality.status==='candidate'?'SwingNet finished. Review the estimated phase positions.':
      'Phase markers withheld. '+quality.reasons.join('. ')+'. Entire clip tracking is still available.');
    render()
  } catch (e) {
    await releaseSessions();
    throw e
  }
}
async function runClub() {
  clearClub();
  const d=await ready(), width=v.videoWidth, height=v.videoHeight;
  const continuous=$('clubMode').value==='continuous';
  const reliable=phaseData?.name===name && phaseData.fps===30 && !!phaseData.probabilities &&
    phaseData.frames===Math.ceil(d*30) && assess(phaseData.events).status==='candidate';
  if (!continuous && !reliable) throw Error('Run local SwingNet first, or select Entire clip.');
  const events=reliable?phaseData.events:[];
  const file=$('clubModel').files[0];
  if (!file) throw Error('Select club_416.onnx');
  const provider=$('clubBackend').value, keep=$('clubKeep').checked;
  const start=clock(), rows=[], tiles=[];
  const cancel=new AbortController();
  const check=()=>{if(cancel.signal.aborted)throw new DOMException('Analysis cancelled','AbortError');};
  $('cancelClub').hidden=false;
  $('cancelClub').onclick=()=>{cancel.abort();$('clubStatus').textContent='Stopping…';};
  $('clubStatus').textContent='Checking video timestamps…';
  processing.clubAttempt={provider,status:'starting'};
  let session;
  try {
    if(provider==='webgpu'&&!navigator.gpu)throw Error('WebGPU unavailable. Select CPU (WASM).');
    let src=null, fallback=null;
    try {
      src=await openTimeline(sourceBlob,width,height,await demuxer(),d);
    } catch(e) {
      if(continuous)throw Error(e.message+'. For tracking, use upright H.264 and a WebCodecs browser.');
      fallback=e.message;
    }
    const timestamps=src?.timestamps||Array.from({length:Math.ceil(d*30)},(_,i)=>Math.round(i*1e6/30));
    const plan=planFrames(timestamps,events,continuous,!src);
    check();
    $('clubStatus').textContent='Loading the verified 416 model…';
    const ort=await loadOrt();
    const setup=clock();
    const acquired=await clubCache.acquire(ort,file,provider);
    session=acquired.session;
    const setupMs=elapsed(setup);
    processing.clubAttempt.status='running';
    const image=document.createElement('canvas'),thumb=document.createElement('canvas');
    image.width=width;image.height=height;
    // Thumbnails only. Pixel measurements always use the source resolution.
    const scale=Math.min(1,720/Math.max(width,height));
    thumb.width=Math.max(1,Math.round(width*scale));thumb.height=Math.max(1,Math.round(height*scale));
    const ctx=image.getContext('2d',{willReadFrequently:true}),small=thumb.getContext('2d');
    const readGray=(x,y,w,h)=>luma(ctx.getImageData(x,y,w,h).data);
    const consume=async(source,item)=>{
      check();
      const t=clock();
      ctx.drawImage(source,0,0,width,height);
      const detail={}, tick=clock(), boxes=await detectClub(ort,session,image,detail);
      const inferenceMs=elapsed(tick);
      check();
      const geometryStart=clock();
      const geometry=clubGeometry(boxes,width,height); // Kept only in JSON as 0.7.2 diagnostic.
      const fit=observe(width,height,boxes,readGray,src?rows.at(-1):null);
      const geometryMs=elapsed(geometryStart), tt=clock();
      small.drawImage(image,0,0,thumb.width,thumb.height);
      tiles.push(thumb.toDataURL('image/jpeg',.84));
      const row={...item,...fit,boxes,geometry,geometryMs,source:src?'WebCodecs':'nominal midpoint seek',
        inferenceMs,detail,thumbnailMs:elapsed(tt),totalMs:elapsed(t)};
      rows.push(row);
      $('clubStatus').textContent='Analysing shaft · '+rows.length+' / '+plan.length;
      $('clubProgress').value=rows.length/plan.length;
      await sleep(0);
    };
    check();
    $('clubProgress').hidden=false;
    let decodeInfo;
    if(src) decodeInfo=await readFrames(src,plan,consume,cancel.signal);
    else {
      for(const row of plan) {
        check();
        await seek(sampleTime(row.frame,30,d));
        await consume(v,row);
      }
      decodeInfo={nominal:true,reason:fallback,processed:rows.length};
    }
    check();
    const result=linkShaft(rows,height);
    const windows=phaseWindows(result.rows,events);
    const subsequent=rows.slice(1).map(r=>r.detail.runMs).sort((a,b)=>a-b);
    const n=subsequent.length;
    clubData={schema:VERSION,name,width,height,model:'club_416.onnx',provider,
      mode:continuous?'all-source-frames':'phase-windows',nominal:!src,
      timeOrigin:'first presentation sample',angleConvention:'CCW from image horizontal, modulo 180 degrees',
      threshold:.5,proposalThreshold:.25,phaseLabels:reliable?'local SwingNet estimates':'none',
      decodeInfo,wasmThreads:ort.env.wasm.numThreads,warmSession:acquired.warm,retainSession:keep,
      previousCompletedSwings:acquired.completed,setupMs,firstInferenceMs:rows[0].detail.runMs,
      medianSubsequentInferenceMs:n?(subsequent[(n-1)>>1]+subsequent[n>>1])/2:null,
      totalMs:elapsed(start),...result,windows};
    const initial=windows[2]?.atPhase?.frame??result.rows.find(r=>r.state==='linked')?.frame;
    clearViewer=inspect($('clubResults'),clubData,tiles,initial);
    clubCache.complete(session);
    processing.clubAttempt.status='complete';
    $('clubStatus').textContent=rows.length+' samples · '+(clubData.totalMs/1000).toFixed(2)+' s · '+
      (acquired.warm?'reused':'new')+' session. '+
      (src?(continuous?'All source frames. ':'Phase windows. '):'Nominal seek times. Linking disabled. ')+
      (reliable?'Phase markers are estimates.':'No reliable local phase markers.');
    status('Shaft analysis complete. Review the timeline in section 02.');
  } catch(e) {
    clubData=null;
    const cancelled=e.name==='AbortError';
    processing.clubAttempt={provider,status:cancelled?'cancelled':'error',message:e.message,completedFrames:rows.length};
    if (!cancelled) await clubCache.discard().catch(()=>{});
    $('clubStatus').textContent=cancelled?'Analysis stopped. Partial results discarded.':'Club analysis unavailable. '+e.message;
    if(cancelled){status('Shaft analysis cancelled.');return;}
    throw e;
  } finally {
    $('clubProgress').hidden=true;$('clubProgress').value=0;
    $('cancelClub').hidden=true;$('cancelClub').onclick=null;
    if(!keep) await clubCache.discard();
    $('clubMemory').textContent=clubCache.active?'Club session retained in memory.':'No retained club session.';
  }
}
$('clubRun').onclick = () => task(async()=>{
  try {await runClub();}
  catch(e){$('clubStatus').textContent='Club analysis unavailable. '+e.message;throw e;}
});
$('clubMode').onchange=clearClub;
$('clubModel').onchange = () => {
  clearClub();
  $('clubMemory').textContent =
    'Model selection changed. The previous session will be released before the next analysis.'
};
$('clubBackend').onchange = () => {
  clearClub();
  $('clubMemory').textContent = 'Backend changed. The previous session will be released before the next analysis.'
};
$('clubRelease').onclick = () => task(async () => {
  await clubCache.discard();
  $('clubMemory').textContent = 'Club session released.';
  status('Club model released from memory. Existing results retained.')
});

$('phase').onclick = () => task(runPhase);
$('both').onclick = () => task(async () => {
  clearAnalysis();
  await runPose();
  await runPhase()
});
$('quick').onclick = () => task(async () => {
  if ($('framing').value !== 'full') throw Error(
    'Quick mode requires Original frame. Choose it or use Full timeline.');
  clearAnalysis();
  await ready();
  await prepareShared();
  try {
    await runPhase();
    if (assess(phaseData.events).status === 'review') {
      if ($('clubEnable').checked && $('clubMode').value==='continuous') await runClub();
      status('Swing candidate requires review: ' + assess(phaseData.events).reasons.join('; '));
      return
    }
    if (cache && Number($('sampleRate').value) === 30) {
      const targets = new Set(phaseSampleIndices(phaseData.events, 30, cache.grid.length).map(i => cache.grid[
        i]));
      cache = null;
      await prepareShared(targets)
    } else cache = null;
    try {
      await runPose(true);
    } catch (e) {
      cache=null;
      if (!$('clubEnable').checked) throw e;
      processing.poseError=e.message;
      await runClub();
      status('Body analysis unavailable. '+e.message+'. See section 02 for shaft results.');
      return;
    }
    cache=null;
    if ($('clubEnable').checked) {
      try {
        await runClub()
      } catch (e) {
        $('clubStatus').textContent = 'Club analysis unavailable: ' + e.message;
        status('Body and phase results retained. Club analysis failed.')
      }
    }
  } finally {
    cache = null
  }
});

function render() {
  report = null;
  $('phaseButtons').replaceChildren();
  $('metrics').replaceChildren();
  $('review').hidden = true;
  $('reviewNote').textContent = '';
  $('coach').textContent = 'Verify the camera view and the phase markers before drawing conclusions.';
  if (!phaseData || !poseData) {
    $('summary').textContent = phaseData && assess(phaseData.events).status==='review' ?
      'Phase labels withheld. Check the original video.' : 'Body comparisons require both phase and pose data.';
    return
  }
  try {
    if (key(phaseData.name) !== key(poseData.metadata.name)) throw Error('Pose and phase names must match');
    let duration = phaseData.frames / phaseData.fps * 1000;
    if (Math.abs(duration - poseData.metadata.durationMs) > 120) throw Error(
      'Clip durations differ; do not combine these files');
    const gate=assess(phaseData.events);
    if(gate.status==='review'){
      $('summary').textContent='Body comparisons withheld. '+gate.reasons.join('. ')+'.';
      return;
    }
    report = phaseQuality(poseData, phaseData.events);
    report.acceptance = assess(phaseData.events);
    $('summary').textContent = phaseData.method + ' · ' + report.quality + ' · ' + report.coverage +
      '% usable torso/head samples' + (report.coverageMode === 'phase-windows' ?
        ' in sampled phase windows; continuous coverage not measured' : ' · largest pose gap ' + report.maxGap + ' ms'
        ) + ' · ' + report.duplicateFraction + '% identical consecutive-grid poses. Estimated top to impact: ' +
      report.downMs + ' ms (' + report.timingStatus + ').';
    let table = document.createElement('table'),
      head = table.insertRow();
    for (let t of ['Phase', 'Time', 'Head Δ', 'Hip Δ', 'Torso Δ']) {
      let th = document.createElement('th');
      th.textContent = t;
      head.append(th)
    }
    for (let e of report.phases) {
      const q = report.phaseQuality.find(x => x.event === e.event);
      e = {
        ...e,
        headShift: q.metrics.head.value,
        hipShift: q.metrics.hip.value,
        tiltChange: q.metrics.tilt.value
      };
      let row = table.insertRow();
      for (let t of [e.event, (e.time_ms / 1000).toFixed(2) + ' s', e.headShift === null ? '—' : e.headShift + '%', e
          .hipShift === null ? '—' : e.hipShift + '%', e.tiltChange === null ? '—' : e.tiltChange + '°'
        ]) row.insertCell().textContent = t;
      let b = document.createElement('button');
      b.textContent = e.event;
      b.onclick = () => review(e);
      $('phaseButtons').append(b)
    }
    $('metrics').append(table);
    let note = document.createElement('p');
    note.className = 'muted';
    note.textContent =
      'Head/hip shifts are signed screen-horizontal displacement relative to estimated address, normalized by torso length. Torso is a projected signed angle. Missing values are withheld. Address confidence can be low; verify the reference before interpreting changes.';
    $('metrics').append(note);
    $('coach').textContent = report.timingStatus !== 'candidate' || !report.quality.startsWith('usable') ?
      'Let’s review the key frames before making a swing change. The current measurements need verification.' :
      'Review address and impact side by side. Make three natural swings from the same camera setup and compare your projected posture and head position. Do not chase smaller movement automatically.'
  } catch (e) {
    $('summary').textContent = e.message
  }
}
async function review(e) {
  if (busy) return;
  try {
    let c = $('review'),
      ctx = c.getContext('2d'),
      m = poseData.metadata,
      f = poseData.frames.reduce((a, b) => Math.abs(a.t - e.time_ms) < Math.abs(b.t - e.time_ms) ? a : b);
    c.width = m.width || 512;
    c.height = m.height || Math.round(c.width / m.aspect);
    ctx.fillStyle = '#102219';
    ctx.fillRect(0, 0, c.width, c.height);
    if (clipURL && key(name) === key(m.name)) {
      await seek(Math.min(e.time_ms / 1000 + .5 / (phaseData.fps || 30), v.duration - .001));
      ctx.drawImage(v, 0, 0, c.width, c.height)
    }
    let ix = poseData.landmarkIndices || indices;
    const get = (i) => {
      let p = f.p?.[ix.indexOf(i)];
      return p && p[3] >= .55 ? p : null
    };
    ctx.strokeStyle = '#e7c780';
    ctx.lineWidth = 3;
    for (let [a, b] of [
        [11, 12],
        [11, 13],
        [13, 15],
        [12, 14],
        [14, 16],
        [11, 23],
        [12, 24],
        [23, 24],
        [23, 25],
        [24, 26],
        [25, 27],
        [26, 28]
      ]) {
      let x = get(a),
        y = get(b);
      if (x && y) {
        ctx.beginPath();
        ctx.moveTo(x[0] * c.width, x[1] * c.height);
        ctx.lineTo(y[0] * c.width, y[1] * c.height);
        ctx.stroke()
      }
    }
    c.hidden = false;
    $('reviewNote').textContent = e.event + ' · phase ' + Math.round(e.time_ms) + ' ms · nearest pose ' + Math
      .round(f.t) + ' ms · model score ' + Math.round(e.score * 100) + '% (not calibrated accuracy).'
  } catch (err) {
    status('Replay failed: ' + err.message)
  }
}
$('voice').onclick = () => {
  if ('speechSynthesis' in window) {
    let u = new SpeechSynthesisUtterance($('coach').textContent);
    u.lang = 'en-US';
    speechSynthesis.cancel();
    speechSynthesis.speak(u)
  }
};
$('export').onclick = () => {
  let a = document.createElement('a'),
    u = URL.createObjectURL(new Blob([JSON.stringify({
      schema: 'precision-engine-08-preview',
      name,
      recordSettings:recordSettings?{width:recordSettings.width,height:recordSettings.height,frameRate:recordSettings.frameRate}:null,
      processing,
      taskDiagnostics,
      pose: poseData,
      phase: phaseData,
      report,
      club: clubData
    }, null, 2)], {
      type: 'application/json'
    }));
  a.href = u;
  a.download = 'golf-precision-lab-08.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000)
};

async function releaseSessions() {
  const old = sessions;
  sessions = null;
  if (old) {
    await old.cnn.release();
    await old.rnn.release()
  }
}

function modelDB() {
  return new Promise((resolve, reject) => {
    let q = indexedDB.open('golf-precision-models', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('models');
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error)
  })
}
async function modelOp(mode, action) {
  let db = await modelDB();
  try {
    return await new Promise((resolve, reject) => {
      let tx = db.transaction('models', mode),
        q = action(tx.objectStore('models'));
      tx.oncomplete = () => resolve(q.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || Error('Storage transaction aborted'))
    })
  } finally {
    db.close()
  }
}
async function readModels() {
  try {
    storedModels = await modelOp('readonly', s => s.get('swingnet')) || null;
    $('modelStatus').textContent = storedModels ? 'Two saved model files available on this browser.' :
      'No saved models. Select both ONNX files.'
  } catch (e) {
    $('modelStatus').textContent = 'Local model storage unavailable. Select the files manually.'
  }
}
$('remember').onclick = async () => {
  if (busy) return;
  try {
    let cnn = $('cnn').files[0],
      rnn = $('rnn').files[0];
    if (!cnn || !rnn) throw Error('Select both model files first');
    await modelOp('readwrite', s => s.put({
      cnn,
      rnn
    }, 'swingnet'));
    await readModels()
  } catch (e) {
    $('modelStatus').textContent = 'Could not save models: ' + e.message
  }
};
$('forget').onclick = async () => {
  if (busy) return;
  try {
    await releaseSessions();
    $('cnn').value = '';
    $('rnn').value = '';
    await modelOp('readwrite', s => s.delete('swingnet'));
    await readModels()
  } catch (e) {
    $('modelStatus').textContent = 'Could not delete models: ' + e.message
  }
};
readModels();