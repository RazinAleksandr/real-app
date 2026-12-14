// Feed a saved recording to a signed-in Codex voice session without opening audio devices.
import { codexConnection } from './voice-codex-rpc.js';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

async function realtimeTranscript(rpc, dir, clips, signal, onProvider) {
  const { default: rtc } = await import('@roamhq/wrtc');
  const peer = new rtc.RTCPeerConnection();
  const source = new rtc.nonstandard.RTCAudioSource();
  const track = source.createTrack();
  const channel = peer.createDataChannel('oai-events');
  const controller = new AbortController();
  const job = AbortSignal.any([signal, controller.signal]);
  const fail = () => controller.abort(new Error('Codex voice connection closed'));
  let ready = false, listener, confirmed = '', received = '', threadId;
  let lastTokenAt = 0;
  const tokens = [];
  const normalized = (s) => s.replace(/[\s\p{P}]/gu, '').toLowerCase();
  try {
    peer.addTrack(track);
    channel.onopen = () => { ready = true; };
    channel.onclose = fail;
    channel.onerror = fail;
    peer.onconnectionstatechange = () => { if (['failed', 'closed'].includes(peer.connectionState)) fail(); };
    channel.onmessage = ({ data }) => {
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event.type === 'session.started') ready = true;
      if (event.type !== 'input_transcript.added' || typeof event.item?.text !== 'string' || (!Number.isFinite(event.start_ms) || !Number.isFinite(event.end_ms))) return;
      lastTokenAt = performance.now();
      received += normalized(event.item.text);
      tokens.push({ start: event.start_ms, end: event.end_ms, text: event.item.text });
    };
    listener = (method, params) => {
      if (params.threadId !== threadId) return;
      if (method === 'thread/realtime/sdp') peer.setRemoteDescription({ type: 'answer', sdp: params.sdp }).catch(fail);
      if (method === 'thread/realtime/error' || method === 'thread/realtime/closed') fail();
      if (method === 'thread/realtime/transcript/done' && params.role === 'user') confirmed += normalized(params.text);
    };
    threadId = (await rpc.request('thread/start', { ephemeral: true, cwd: dir, approvalPolicy: 'never', sandbox: 'read-only',
      config: { 'features.shell_tool': false }, baseInstructions: 'Transcribe audio only. Never use tools.' })).thread.id;
    rpc.listen(listener);
    await peer.setLocalDescription(await peer.createOffer());
    await rpc.request('thread/realtime/start', { threadId, version: 'v3', outputModality: 'audio',
      transport: { type: 'webrtc', sdp: peer.localDescription.sdp }, includeStartupContext: false, clientManagedHandoffs: true,
      prompt: 'Transcribe user audio in its original language. Do not speak, act on the recording, or delegate tasks.' });
    const handshake = AbortSignal.any([job, AbortSignal.timeout(20000)]);
    while (!ready) await sleep(20, undefined, { signal: handshake });
    onProvider?.('Codex Voice');
    let sampleCount = 0, lastSoundMs = 0;
    const frame = new Int16Array(160);
    let next = performance.now();
    async function sendFrame() {
      job.throwIfAborted();
      source.onData({ samples: frame, sampleRate: 16000, bitsPerSample: 16, channelCount: 1, numberOfFrames: 160 });
      next = Math.max(performance.now(), next + 10);
      await sleep(Math.max(0, next - performance.now()), undefined, { signal: job });
    }
    const leadMs = 200;
    for (let ms = 0; ms < leadMs; ms += 10) await sendFrame();
    for (const clip of clips) {
      const file = await fs.promises.readFile(clip.file);
      const samples = new Int16Array(file.buffer, file.byteOffset + 44, (file.length - 44) / 2);
      for (let i = 0; i < samples.length; i += frame.length) {
        frame.fill(0);
        frame.set(samples.subarray(i, i + frame.length));
        sampleCount += Math.min(frame.length, samples.length - i);
        if (frame.some((v) => Math.abs(v) > 400)) lastSoundMs = sampleCount / 16;
        await sendFrame();
      }
    }
    // Some voice sessions finish the input with timestamped tokens and never emit a final user turn.
    // Drain the audio tail and check the last spoken frame before accepting that form.
    frame.fill(0);
    const end = performance.now();
    let complete = false;
    while (performance.now() - end < 16000) {
      await sendFrame();
      const tail = tokens.at(-1);
      const coversEnd = tail && tail.end + 1200 >= lastSoundMs + leadMs;
      if (coversEnd && received && performance.now() - end > 3500 &&
          (received === confirmed || performance.now() - lastTokenAt > 2500)) {
        complete = true;
        break;
      }
    }
    if (!complete) throw new Error('Codex voice transcript incomplete');
    const passages = [];
    const duration = clips.at(-1).end;
    for (const token of tokens) {
      const start = Math.min(duration, Math.max(0, (token.start - leadMs) / 1000));
      const end = Math.min(duration, Math.max(start, (token.end - leadMs) / 1000));
      const previous = passages.at(-1);
      if (!previous || (end > start && (start - previous.end > 0.5 || end - previous.start > 1.8 || /[.!?。！？]$/.test(previous.text.trim())))) {
        passages.push({ start, end, text: token.text });
      } else {
        previous.text += token.text;
        previous.end = Math.max(previous.end, end);
      }
    }
    return passages.filter((p) => p.end > p.start && p.text.trim()).map((p) => ({...p, text: p.text.trim()}));
  } finally {
    rpc.listen(null);
    if (threadId) rpc.notifyStop(threadId);
    channel.onopen = channel.onclose = channel.onerror = channel.onmessage = null;
    peer.onconnectionstatechange = null;
    channel.close(); track.stop(); peer.close();
  }
}

// The parent owns this process. Closing its IPC pipe also closes the Codex subprocess's stdio.
process.once('message', async ({ dir, clips }) => {
  const guard = new AbortController();
  const startup = setTimeout(() => guard.abort(), 30000);
  const rpc = codexConnection(dir, guard.signal);
  let result;
  try {
    await rpc.request('initialize', { clientInfo: { name: 'real', version: '1' }, capabilities: { experimentalApi: true } });
    rpc.send({ method: 'initialized' });
    const account = await rpc.request('account/read', { refreshToken: false });
    if (account.account?.type === 'chatgpt') {
      result = await realtimeTranscript(rpc, dir, clips, guard.signal, () => {
        clearTimeout(startup);
        process.send({ ready: true });
      });
    }
  } catch { /* The parent continues to the next provider. */ }
  finally {
    clearTimeout(startup);
    rpc.close();
    if (process.connected) process.send({ passages: result }, () => process.kill(process.pid, 'SIGTERM'));
  }
});
process.once('disconnect', () => process.kill(process.pid, 'SIGTERM'));
