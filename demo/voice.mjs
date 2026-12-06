#!/usr/bin/env node
// Speaks the guide's voice-over (captions.js → voice) with Piper, a local neural text-to-speech engine: no account,
// no cloud. Writes one clip per beat to demo/assets/voice/<lang>-<n>.m4a and their lengths to voice.json; the
// recorder (record.mjs) lays them on the video at the cues in timeline.js. The clips are committed, so a render
// does not need Piper; run this only after changing the words or the voice.
//
//   node demo/voice.mjs                     → both languages with the default voices
//   node demo/voice.mjs --lang en --en en_US-joe-medium
//
// The video is public, so a voice must come from recordings that allow it: CC0, public domain or CC BY (the MODEL_CARD
// of each voice at huggingface.co/rhasspy/piper-voices). Several popular ones (ryan, ruslan, lessac) are non-commercial.
//
// Piper once: python3 -m venv ~/.cache/real-demo/venv && ~/.cache/real-demo/venv/bin/pip install piper-tts
// (or set PIPER_PYTHON to a Python that has it). Voices download on first use to ~/.cache/real-demo/voices.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import TEXT from './captions.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'assets', 'voice');
const cache = path.join(os.homedir(), '.cache', 'real-demo');
const py = process.env.PIPER_PYTHON || path.join(cache, 'venv', 'bin', 'python');
const voices = path.join(cache, 'voices');
const args = process.argv.slice(2);
const opt = (name, dflt) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : dflt);
// Voice per language (both CC0), and its pace (Piper's length scale: above 1 is slower).
const VOICE = {
  en: { model: opt('en', 'en_US-mike-medium'), pace: Number(opt('en-pace', 1)) },
  ru: { model: opt('ru', 'ru_RU-dmitri-medium'), pace: Number(opt('ru-pace', 0.96)) },
};
const LANGS = opt('lang', 'all') === 'all' ? ['ru', 'en'] : [opt('lang')];

function run(cmd, argv, input) {
  const r = spawnSync(cmd, argv, { input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.slice(0, 4).join(' ')}… failed: ${r.stderr}`);
  return r.stdout.toString();
}
if (!existsSync(py)) throw new Error(`no Piper Python at ${py}: see the comment at the top of demo/voice.mjs`);
await mkdir(out, { recursive: true });
await mkdir(voices, { recursive: true });
const meta = existsSync(path.join(out, 'voice.json')) ? JSON.parse(await readFile(path.join(out, 'voice.json'), 'utf8')) : {};

for (const lang of LANGS) {
  const { model, pace } = VOICE[lang];
  if (!existsSync(path.join(voices, `${model}.onnx`))) run(py, ['-m', 'piper.download_voices', '--data-dir', voices, model]);
  const lengths = [];
  for (const [i, line] of TEXT[lang].voice.entries()) {
    const wav = path.join(out, `.tmp-${lang}-${i}.wav`);
    run(py, ['-m', 'piper', '-m', model, '--data-dir', voices, '--length-scale', String(pace), '--sentence-silence', '0.28', '-f', wav], line);
    const clip = path.join(out, `${lang}-${i}.m4a`);
    // trim the silence at both ends, a gentle high-pass, then AAC mono
    run('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-af',
      'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse,highpass=f=70',
      '-ar', '48000', '-ac', '1', '-c:a', 'aac', '-b:a', '96k', clip]);
    await rm(wav);
    const d = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', clip]).trim());
    lengths.push(+d.toFixed(2));
    console.log(`[voice] ${lang}-${i}.m4a ${d.toFixed(2)} s  ${line}`);
  }
  meta[lang] = { engine: 'piper', model, pace, lengths };
}
await writeFile(path.join(out, 'voice.json'), JSON.stringify(meta, null, 1) + '\n');
console.log(`[voice] wrote ${path.relative(process.cwd(), out)}/voice.json`);
