// Display-order H.264 frames. Bounded queue, explicit ownership, no implicit
// substitution of a 30 Hz seek for a source frame.
export async function demuxer() {
  const lib = await import('https://cdn.jsdelivr.net/npm/mp4box@0.5.4/+esm');
  const mp = lib.default?.createFile ? lib.default : lib;
  if (!mp.createFile || !mp.DataStream) throw Error('MP4Box unavailable');
  return mp;
}

export async function openTimeline(file, width, height, mp, duration) {
  if (!globalThis.VideoDecoder || !globalThis.EncodedVideoChunk) throw Error('WebCodecs unavailable');
  if (!file || file.size > 100*1024*1024) throw Error('Use an MP4/MOV file under 100 MB');
  const reader=mp.createFile();
  let track, failure;
  const samples=[];
  reader.onError=e=>{ failure=Error(String(e)); };
  reader.onReady=info=>{
    if (info.videoTracks.length!==1) {failure=Error('One video track required');return;}
    track=info.videoTracks[0];
    reader.setExtractionOptions(track.id,null,{nbSamples:1000});
    reader.start();
  };
  reader.onSamples=(id,user,batch)=>samples.push(...batch);
  const buffer=await file.arrayBuffer();
  buffer.fileStart=0;
  reader.appendBuffer(buffer);
  reader.flush();
  if (failure) throw failure;
  if (!track || !samples.length || samples.length!==track.nb_samples) throw Error('Incomplete video demux');
  if (!track.codec.startsWith('avc1') || samples.length>720 || track.duration/track.timescale>12.1)
    throw Error('Use H.264 MP4/MOV, up to 720 frames and 12 seconds');
  const m=track.matrix;
  if (m && (m[0]!==65536 || m[1]!==0 || m[3]!==0 || m[4]!==65536))
    throw Error('Export the video upright without a rotation tag');
  const entry=reader.getTrackById(track.id).mdia.minf.stbl.stsd.entries[0];
  if (!entry.avcC || track.video.width!==width || track.video.height!==height)
    throw Error('Unexpected image size, rotation or codec');
  if (samples.some(s=>!(s.timescale>0 && s.duration>0 && Number.isFinite(s.cts))))
    throw Error('Missing sample timing');
  const origin=Math.min(...samples.map(s=>s.cts/s.timescale));
  const edits=track.edits||[];
  if (edits.length>1 || edits.some(e=>e.media_rate_integer!==1 || e.media_rate_fraction!==0 ||
      e.media_time<0 || Math.abs(e.media_time/track.timescale-origin)>.0005))
    throw Error('Edited or time-shifted video. Export a single normal-speed clip');
  const pts=samples.map(s=>Math.round((s.cts/s.timescale-origin)*1e6));
  const timestamps=pts.slice().sort((a,b)=>a-b);
  if (new Set(pts).size!==pts.length) throw Error('Duplicate frame timestamps');
  const last=samples[pts.indexOf(timestamps.at(-1))];
  const end=timestamps.at(-1)/1e6+last.duration/last.timescale;
  if (!Number.isFinite(duration) || Math.abs(end-duration)>.05) throw Error('Video duration mismatch');
  const ds=new mp.DataStream(undefined,0,mp.DataStream.BIG_ENDIAN);
  entry.avcC.write(ds);
  const config={codec:track.codec, description:new Uint8Array(ds.buffer,8,ds.position-8),
    codedWidth:width,codedHeight:height};
  if (!(await VideoDecoder.isConfigSupported(config)).supported) throw Error('Unsupported decoder configuration');
  return {samples,pts,timestamps,config,width,height,originUs:Math.round(origin*1e6)};
}

export async function readFrames(src, plan, consume, signal) {
  const {samples,pts,timestamps,config,width,height}=src;
  const wanted=new Map(plan.map(row=>[row.sourceTimestampUs,row]));
  if (wanted.size!==plan.length || plan.some(row=>timestamps[row.frame]!==row.sourceTimestampUs))
    throw Error('Plan does not match the source timestamps');
  const queue=[];
  let seen=0,processed=0,failure=null,peak=0;
  const decoder=new VideoDecoder({
    error:e=>{failure=e;},
    output:frame=>{
      const t=frame.timestamp;
      if (failure || signal?.aborted) {frame.close();return;}
      if (t!==timestamps[seen++] || frame.displayWidth!==width || frame.displayHeight!==height) {
        frame.close(); failure=Error('Frame order, orientation or size mismatch');return;
      }
      if (!wanted.has(t)) {frame.close();return;}
      if (queue.length>=16) {frame.close();failure=Error('Decoder queue overflow');return;}
      queue.push(frame);
      peak=Math.max(peak,queue.length);
    }
  });
  const check=()=>{
    if (signal?.aborted) throw new DOMException('Analysis cancelled','AbortError');
    if (failure) throw failure;
  };
  async function drain(){
    while(queue.length) {
      check();
      const f=queue.shift(), row=wanted.get(f.timestamp);
      try {await consume(f,row);processed++;}
      finally {f.close();}
    }
    check();
  }
  try {
    decoder.configure(config);
    for(let i=0;i<samples.length;i++){
      check();
      if (queue.length) await drain();
      while(decoder.decodeQueueSize>4) {
        await new Promise(resolve=>setTimeout(resolve,2));
        await drain();
      }
      const s=samples[i];
      decoder.decode(new EncodedVideoChunk({type:s.is_sync?'key':'delta',timestamp:pts[i],
        duration:Math.round(s.duration/s.timescale*1e6),data:s.data}));
    }
    await decoder.flush();
    await drain();
    if (seen!==timestamps.length || processed!==wanted.size) throw Error('Source frames missing');
    return {decoded:seen,processed,peakQueue:peak,codec:config.codec,originUs:src.originUs};
  } finally {
    if (decoder.state!=='closed') decoder.close();
    for (const f of queue) f.close();
  }
}
