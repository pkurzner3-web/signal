// Buyer-question test: does Signal answer from the docs, say "Not in docs", or stay quiet, as it should?
// Runs each line in evals/answers/questions.json through the same steps the app uses (find the question,
// pick document passages, ask the AI) and checks the outcome against "expect".
//
//   SIGNAL_PASSCODE=... npm run eval:answers                    (local dev server, http://localhost:3000)
//   SIGNAL_PASSCODE=... npm run eval:answers -- --url=https://... (any deployed build)
//
// Writes evals/results/answers-<time>.json and prints accuracy and timing.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLogic } from '../tests/load-logic.mjs';

const L = loadLogic();
const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v === undefined ? true : v]; }));
const URL_BASE = (args.url || process.env.SIGNAL_URL || 'http://localhost:3000').replace(/\/$/, '');
const PASSCODE = process.env.SIGNAL_PASSCODE;
if (!PASSCODE) { console.error('Set SIGNAL_PASSCODE to the team passcode.'); process.exit(2); }

// Paced like the app (about 14 AI requests a minute on Gemini's free tier). Override with --gap=ms.
const GAP_MS = Number(args.gap || 4500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Same settings as the app (CONFIG.answerPassages, CONFIG.answerChunkChars).
const PASSAGES = 5;
const CHUNK_CHARS = 700;

const set = JSON.parse(readFileSync(path.join(here, 'answers', 'questions.json'), 'utf8'));
const docs = set.docs.map((f) => ({ name: path.basename(f), tag: 'team', text: readFileSync(path.join(here, 'answers', f), 'utf8') }));
const chunks = L.chunkDocs(docs, CHUNK_CHARS);

async function ask(say) {
  const question = L.findQuestion(say);
  if (!question) return { outcome: 'none', gate: 'no question found', ms: 0 };
  const ranked = L.rankChunks(chunks, question + ' ' + say.slice(-300), chunks.length);
  const small = chunks.length <= PASSAGES * 2;
  const passages = small ? ranked.concat(chunks.filter((c) => !ranked.some((r) => r.text === c.text))) : (ranked.length ? ranked : chunks).slice(0, PASSAGES);
  let res, d, ms;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(15000); // busy or rate limited: wait and try again, like the app
    const t0 = Date.now();
    res = await fetch(URL_BASE + '/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-passcode': PASSCODE },
      body: JSON.stringify({ mode: 'answer', meetingType: 'sales', otherLabel: 'Prospect', question, recent: say, excerpts: passages.map((p) => ({ name: p.name, tag: 'Team', text: p.text })) }),
    });
    ms = Date.now() - t0;
    d = await res.json().catch(() => ({}));
    if (res.ok || ![429, 500, 502, 503].includes(res.status)) break;
  }
  if (!res.ok) return { outcome: 'error', error: d.error || res.status, ms };
  return {
    outcome: d.answerable ? 'answer' : d.notInDocs ? 'not_in_docs' : 'none',
    text: d.answerable ? d.answer : d.say || '',
    source: d.source || '',
    ms,
  };
}

const rows = [];
for (const q of set.questions) {
  if (rows.length) await sleep(GAP_MS);
  const r = await ask(q.say);
  rows.push({ ...q, ...r, right: r.outcome === q.expect });
  console.log(`${r.outcome === q.expect ? 'ok   ' : 'WRONG'} ${String(r.ms).padStart(5)} ms  expect ${q.expect.padEnd(11)} got ${r.outcome.padEnd(11)} ${q.say}`);
}

const pct = (xs) => (xs.length ? Math.round((100 * xs.filter((r) => r.right).length) / xs.length) : null);
const byExpect = Object.fromEntries(['answer', 'not_in_docs', 'none'].map((k) => [k, pct(rows.filter((r) => r.expect === k))]));
const timed = rows.filter((r) => r.ms > 0).map((r) => r.ms);
const summary = {
  right_pct: pct(rows),
  right: rows.filter((r) => r.right).length,
  of: rows.length,
  by_expected: byExpect,
  errors: rows.filter((r) => r.outcome === 'error').length,
  made_up_answers: rows.filter((r) => r.expect !== 'answer' && r.outcome === 'answer').length,
  ms_p50: L.percentile(timed, 50),
  ms_p95: L.percentile(timed, 95),
};
console.log('\n' + JSON.stringify(summary, null, 2));
mkdirSync(path.join(here, 'results'), { recursive: true });
const file = path.join(here, 'results', `answers-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(file, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), summary, rows }, null, 2));
console.log('Saved ' + path.relative(process.cwd(), file));
