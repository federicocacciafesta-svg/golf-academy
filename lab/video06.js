// MP4/MOV direct decoding, experimental. No upload of media.
// Caller supplies MP4Box (0.5.4 API) and consumes each decoded frame synchronously.
export async function decodeVideo(file, MP4Box, consume) {
 if(!globalThis.VideoDecoder||!globalThis.EncodedVideoChunk)throw Error('WebCodecs unavailable');
 if(!MP4Box?.createFile||!MP4Box?.DataStream)throw Error('MP4 demuxer unavailable');
 if(file.size>100*1024*1024)throw Error('Clip exceeds 100 MB limit');
 const start=performance.now(), mp4=MP4Box.createFile();
 let info=null, samples=[], failure=null;
 mp4.onError=e=>{failure=Error(String(e))};
 mp4.onReady=x=>{info=x;const t=x.videoTracks[0];if(!t){failure=Error('No video track');return}mp4.setExtractionOptions(t.id,null,{nbSamples:1000});mp4.start()};
 mp4.onSamples=(id,user,batch)=>samples.push(...batch);
 const bytes=await file.arrayBuffer();bytes.fileStart=0;mp4.appendBuffer(bytes);mp4.flush();
 if(failure)throw failure;
 const t=info?.videoTracks?.[0];
 if(!t||!samples.length||samples.length!==t.nb_samples)throw Error('Incomplete video demux');
 if(!t.codec.startsWith('avc1')||samples.length>720||t.duration/t.timescale>12.1)throw Error('Unsupported codec or clip duration');
 const track=mp4.getTrackById(t.id),entry=track.mdia.minf.stbl.stsd.entries[0];
 if(!entry.avcC)throw Error('Missing AVC configuration');
 const ds=new MP4Box.DataStream(undefined,0,MP4Box.DataStream.BIG_ENDIAN);entry.avcC.write(ds);
 const config={codec:t.codec,description:new Uint8Array(ds.buffer,8,ds.position-8),codedWidth:t.video.width,codedHeight:t.video.height};
 if(!(await VideoDecoder.isConfigSupported(config)).supported)throw Error('Decoder configuration unsupported');
 const origin=Math.min(...samples.map(s=>s.cts/s.timescale));
 const expected=samples.map(s=>Math.round((s.cts/s.timescale-origin)*1e6));
 if(new Set(expected).size!==expected.length)throw Error('Duplicate source timestamps');
 const pending=new Set(expected), seen=[];
 const decoder=new VideoDecoder({error:e=>{failure=e},output:f=>{try{if(!pending.delete(f.timestamp))throw Error('Unexpected decoded timestamp');consume(f,f.timestamp);seen.push(f.timestamp)}catch(e){failure=e}finally{f.close()}}});
 try{
 decoder.configure(config);
 for(let i=0;i<samples.length;i++){
 if(failure)throw failure;
 const s=samples[i];decoder.decode(new EncodedVideoChunk({type:s.is_sync?'key':'delta',timestamp:expected[i],duration:Math.round(s.duration/s.timescale*1e6),data:s.data}));
 if(decoder.decodeQueueSize>16)await new Promise(resolve=>setTimeout(resolve,0));
 }
 await decoder.flush();if(failure)throw failure;if(pending.size)throw Error('Missing decoded frames: '+pending.size);
 return {frames:seen.length,timestamps:seen.sort((a,b)=>a-b),elapsedMs:performance.now()-start,codec:t.codec};
 }finally{if(decoder.state!=='closed')decoder.close()}
}
export function selectGrid(timestamps,fps=30){
 if(!timestamps.length||!Number.isFinite(fps)||fps<=0||timestamps.some((t,i)=>!Number.isFinite(t)||(i&&t<=timestamps[i-1])))throw Error('Invalid timestamps');
 const step=1e6/fps, result=[];let j=0;
 for(let t=0;t<=timestamps[timestamps.length-1]+step/4;t+=step){
 while(j+1<timestamps.length&&Math.abs(timestamps[j+1]-t)<Math.abs(timestamps[j]-t))j++;
 if(Math.abs(timestamps[j]-t)>step/2||result.at(-1)===j)throw Error('Incomplete sampling grid');
 result.push(j);
 }return result;
}
