// Exercise the Codex stdio and transcription HTTP contracts with generated audio and no credentials.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-transcription-test-'));
const savedFetch = globalThis.fetch;
try {
  const cmd = path.join(dir, 'test-codex');
  fs.writeFileSync(cmd, '#!/usr/bin/env node\n' + String.raw`
const rl = require('node:readline').createInterface({input:process.stdin});
const send = (o) => console.log(JSON.stringify(o));
rl.on('line', s => {
 const m = JSON.parse(s);
 if (m.id == null) return;
 let result = {};
 if (m.method === 'account/read') result = {account:process.env.TEST_CHATGPT === '1' ? {type:'chatgpt'} : null};
 if (m.method === 'thread/realtime/start') {
   require('node:fs').writeFileSync(process.env.TEST_VOICE_CALL,JSON.stringify({transport:m.params.transport.type,hasOffer:m.params.transport.sdp.includes('m=audio'),managed:m.params.clientManagedHandoffs}));
   send({id:m.id,error:{code:-1,message:'Test voice unavailable'}});return;
 }
 if (m.method === 'model/list') result = {data:[{id:'sample',inputModalities:process.env.TEST_AUDIO === '1' ? ['text','audio'] : ['text']}]};
 if (m.method === 'thread/start') result = {thread:{id:'sample'}};
 send({id:m.id,result});
 if (m.method === 'turn/start') {
   const clips = m.params.input.filter(i=>i.type==='localAudio').map(i=>require('node:fs').existsSync(i.path) ? 'Native transcript' : '');
   send({method:'item/completed',params:{item:{type:'agentMessage',text:JSON.stringify({heard:true,clips})}}});
   send({method:'turn/completed',params:{turn:{status:'completed'}}});
 }
});
`, {mode:0o700});
  process.env.ORBIT_CODEX_BIN = cmd;
  process.env.TEST_AUDIO = '1';
  process.env.OPENAI_API_KEY = 'synthetic-key-for-local-test';
  const {providerPassages} = await import('../lib/voice-providers.js');
  const audio = Buffer.alloc(44 + 16000 * 2 * 12);
  audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);audio.writeUInt16LE(1, 20);audio.writeUInt16LE(1,22);
  audio.writeUInt32LE(16000,24);audio.writeUInt32LE(32000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);
  audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
  const wav=path.join(dir,'sample.wav');fs.writeFileSync(wav,audio);
  let calls=0;
  globalThis.fetch=async (url, opts)=>{
    calls++;
    assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(opts.body.get('model'),'gpt-transcribe');
    assert.equal(opts.headers.authorization,'Bearer synthetic-key-for-local-test');
    assert.ok(opts.body.get('file').size>44);
    return Response.json({text:'Hosted transcript'});
  };
  const native=await providerPassages(wav,dir);
  assert.ok(native.length>1 && native.every(p=>p.text==='Native transcript'));
  assert.equal(calls,0);
  assert.equal(native[0].start,0);assert.equal(native.at(-1).end,12);
  for(let i=1;i<native.length;i++) assert.equal(native[i].start,native[i-1].end);
  console.log('PASS audio-capable Codex takes precedence and uses source timestamps');
  process.env.TEST_AUDIO='0';
  process.env.TEST_CHATGPT='1';
  process.env.TEST_VOICE_CALL=path.join(dir,'voice-call.json');
  const hosted=await providerPassages(wav,dir);
  if (process.platform === 'darwin' && ['arm64','x64'].includes(process.arch)) {
    assert.deepEqual(JSON.parse(fs.readFileSync(process.env.TEST_VOICE_CALL)),{transport:'webrtc',hasOffer:true,managed:true});
    console.log('PASS signed-in text-only Codex tries a WebRTC audio offer before falling back');
  }
  delete process.env.TEST_CHATGPT;
  assert.equal(calls,hosted.length);assert.ok(hosted.every(p=>p.text==='Hosted transcript'));
  console.log('PASS configured transcription API handles text-only Codex');
  globalThis.fetch=async()=>new Response('',{status:401});
  assert.equal(await providerPassages(wav,dir),null);
  delete process.env.OPENAI_API_KEY;
  globalThis.fetch=async()=>{throw Error('unexpected network request')};
  assert.equal(await providerPassages(wav,dir),null);
  console.log('PASS missing credentials or an unavailable API leave the local Whisper fallback');
  const c=new AbortController();c.abort();
  await assert.rejects(providerPassages(wav,dir,c.signal),{name:'AbortError'});
  console.log('PASS cancellation stops provider selection');
} finally { globalThis.fetch=savedFetch;fs.rmSync(dir,{recursive:true,force:true}); }
