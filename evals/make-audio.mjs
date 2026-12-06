// Builds fixture audio from script.json using the Mac's built-in `say` voices (free, offline),
// or Gemini's text-to-speech when script.json has "tts": "gemini" (natural voices, for the demo; needs GEMINI_API_KEY
// in the environment or .env.local). Writes audio.wav, transcript.gold.json and moments.gold.json in each fixture folder.
// A turn's "pauseAfterMs" sets the silence after it (default: 700 ms, every third handoff 250 ms).
// Usage (on a Mac): npm run make-audio            (all fixtures with a script.json)
//                   npm run make-audio -- sales-01-inference-startup
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(here, 'fixtures');
let RATE = 16000; // Mac voices; Gemini voices are 24000
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));

if (process.platform !== 'darwin') {
  console.error('make-audio uses the macOS `say` command. Run it on a Mac, then commit the generated audio.wav files.');
  process.exit(1);
}

function pcmFromWav(file) {
  const buf = readFileSync(file);
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') return buf.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size % 2);
  }
  throw new Error('No audio data in ' + file);
}

function wavFile(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function geminiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const f = path.join(here, '..', '.env.local');
  const m = existsSync(f) && readFileSync(f, 'utf8').match(/^\s*GEMINI_API_KEY\s*=\s*(.*)$/m);
  if (!m) throw new Error('Gemini voices need GEMINI_API_KEY (environment or .env.local)');
  return m[1].trim().replace(/^["']|["']$/g, '');
}

// One turn through Gemini text-to-speech. Returns 16-bit mono PCM at RATE (24 kHz).
// Finished turns are cached outside the repo, so a rerun after a rate limit only asks for what's missing.
const cacheDir = path.join(os.tmpdir(), 'signal-tts-cache');
async function geminiPcm(text, voice, model) {
  mkdirSync(cacheDir, { recursive: true });
  const cached = path.join(cacheDir, createHash('sha1').update(`${model}|${voice}|${text}`).digest('hex') + '.pcm');
  if (existsSync(cached)) return { pcm: readFileSync(cached), cached: true };
  const pcm = await geminiFetch(text, voice, model);
  writeFileSync(cached, pcm);
  return { pcm, cached: false };
}

async function geminiFetch(text, voice, model) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      signal: AbortSignal.timeout(90000),
      headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiKey() },
      body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
    }).catch((e) => ({ ok: false, status: e.name === 'TimeoutError' ? 'timeout' : 'network', json: async () => ({ error: { message: e.message } }) }));
    const j = await r.json().catch(() => ({}));
    const part = r.ok && j.candidates && j.candidates[0].content.parts.find((x) => x.inlineData);
    if (part) {
      const data = Buffer.from(part.inlineData.data, 'base64');
      if (data.toString('ascii', 0, 4) !== 'RIFF') return data; // raw PCM
      const tmp = path.join(os.tmpdir(), `signal-tts-${process.pid}.wav`);
      writeFileSync(tmp, data);
      const pcm = pcmFromWav(tmp);
      rmSync(tmp, { force: true });
      return pcm;
    }
    if (attempt >= 6) throw new Error(`Gemini voice failed (${r.status}): ${JSON.stringify(j).slice(0, 200)}`);
    // The free tier allows 3 voice requests a minute: wait as long as Gemini asks.
    const retry = JSON.stringify(j).match(/"retryDelay":"(\d+)/);
    const wait = retry ? (Number(retry[1]) + 1) * 1000 : 2000 * (attempt + 1);
    if (wait > 5 * 60 * 1000) throw new Error(`Gemini voice quota is used up for ${model} (retry in ${Math.round(wait / 3600000)} h). Try another ttsModel in script.json`);
    const why = (j.error && j.error.message) || 'no audio in the reply';
    process.stdout.write(`    retry ${attempt + 1} in ${Math.round(wait / 1000)} s (${r.status}: ${why.slice(0, 120)})\n`);
    await new Promise((res) => setTimeout(res, wait));
  }
}

const silence = (ms) => Buffer.alloc(Math.round((RATE * ms) / 1000) * 2);
const msOf = (bytes) => Math.round((bytes / 2 / RATE) * 1000);

const dirs = readdirSync(fixturesDir).filter((d) => !d.startsWith('_') && existsSync(path.join(fixturesDir, d, 'script.json')) && (!only.length || only.includes(d)));
for (const id of dirs) {
  const dir = path.join(fixturesDir, id);
  const script = JSON.parse(readFileSync(path.join(dir, 'script.json'), 'utf8'));
  const gemini = script.tts === 'gemini';
  RATE = gemini ? 24000 : 16000;
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'signal-'));
  const parts = [silence(800)];
  let cursor = 800;
  const gold = [];
  const moments = [];
  for (const [i, turn] of script.turns.entries()) {
    const voice = (script.voices || {})[turn.speaker] || (gemini ? 'Kore' : 'Samantha');
    let pcm;
    if (gemini) {
      const got = await geminiPcm(turn.text, voice, turn.ttsModel || script.ttsModel || 'gemini-3.8-flash-tts');
      pcm = got.pcm;
      process.stdout.write(`  turn ${i + 1}/${script.turns.length}${got.cached ? ' (cached)' : ''}\n`);
      if (!got.cached && i < script.turns.length - 1) await new Promise((res) => setTimeout(res, 21000)); // stay under 3 requests a minute
    } else {
      const out = path.join(tmp, `t${i}.wav`);
      execFileSync('say', ['-v', voice, '-o', out, '--file-format=WAVE', `--data-format=LEI16@${RATE}`, turn.text]);
      pcm = pcmFromWav(out);
    }
    const start = cursor;
    const end = start + msOf(pcm.length);
    gold.push({ speaker: turn.speaker, text: turn.text, start, end });
    (turn.moments || []).forEach((m, k) => {
      // A moment with a "term" is timed to when that phrase is spoken (by its place in the line), not to the start of the turn.
      const at = m.term ? turn.text.toLowerCase().indexOf(m.term.toLowerCase()) : -1;
      const time = at > 0 ? start + Math.round(((end - start) * at) / turn.text.length) : start;
      moments.push(Object.assign({ id: `${id}-m${i}-${k}`, type: m.type, keywords: m.keywords, time, turn: i }, m.term ? { term: m.term } : {}, m.expect ? { expect: m.expect } : {}));
    });
    parts.push(pcm);
    const gap = turn.pauseAfterMs != null ? turn.pauseAfterMs : i % 3 === 2 ? 250 : 700; // every third handoff is quick, to test fast back-and-forth
    parts.push(silence(gap));
    cursor = end + gap;
  }
  parts.push(silence(1500));
  writeFileSync(path.join(dir, 'audio.wav'), wavFile(Buffer.concat(parts)));
  writeFileSync(path.join(dir, 'transcript.gold.json'), JSON.stringify(gold, null, 2));
  writeFileSync(path.join(dir, 'moments.gold.json'), JSON.stringify(moments, null, 2));
  rmSync(tmp, { recursive: true, force: true });
  console.log(`${id}: ${(cursor / 1000).toFixed(0)} s, ${gold.length} turns, ${moments.length} moments`);
}
if (!dirs.length) console.log('No fixtures with script.json found.');
