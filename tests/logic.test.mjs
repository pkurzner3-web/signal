import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLogic } from './load-logic.mjs';
const L = loadLogic();
const w = (text, sp, t0, step = 300) => text.split(' ').map((x, i) => ({ text: x, speaker: sp, start: t0 + i * step, end: t0 + i * step + 250 }));

test('WER counts substitutions, deletions and insertions', () => {
  assert.equal(L.wer('that has not changed', 'that has not changed').wer, 0);
  assert.equal(L.wer('that has not changed', "that n't changed").errors, 2);
});

test('speaker change mid-sentence does not split the sentence', () => {
  const words = [...w('What does that mean', 'A', 0), ...w('just expand on that.', 'B', 1200), ...w('Sure, so the model found it.', 'B', 3200)];
  const blocks = L.buildBlocks(words);
  assert.equal(blocks[0].text, 'What does that mean just expand on that.');
  assert.equal(blocks[1].speaker, 'B');
});

test('speaker change after a sentence end starts a new block', () => {
  const words = [...w('Can you expand on that?', 'A', 0), ...w('Yes. The incident was in March.', 'B', 1700)];
  const blocks = L.buildBlocks(words);
  assert.equal(blocks.map((b) => b.speaker).join(','), 'A,B');
});

test('a pause over 1.5 s starts a new block for the same speaker', () => {
  const words = [...w('First point here.', 'A', 0), ...w('Second point after a pause.', 'A', 3000)];
  assert.equal(L.buildBlocks(words).length, 2);
});

test('unclear short fragments merge into the next block', () => {
  const words = [{ text: 'So', speaker: 'PENDING', start: 0, end: 200 }, ...w('we moved to Kubernetes last year.', 'B', 2000)];
  const blocks = L.buildBlocks(words);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text.startsWith('So we moved'), true);
});

test('findQuote maps a quote back to the right line and range', () => {
  const lines = [{ id: 'a', text: 'We run 12,000 H100s across three regions.' }, { id: 'b', text: 'Memory bandwidth is the bottleneck for long context.' }];
  const hit = L.findQuote(lines, 'memory bandwidth is the bottleneck');
  assert.equal(hit.id, 'b');
  assert.equal(lines[1].text.slice(hit.start, hit.end), 'Memory bandwidth is the bottleneck');
  assert.equal(L.findQuote(lines, 'completely unrelated words here'), null);
});

test('parseQuestions reads question, why, quote, score and guide marker', () => {
  const out = L.parseQuestions('1. [guide] How do you handle on-call? :: on your guide :: "on-call rotation" :: 5\n2. What broke first? :: they named scale issues :: "it broke at scale" :: 4');
  assert.equal(out[0].guide, true);
  assert.equal(out[0].quote, 'on-call rotation');
  assert.equal(out[1].score, 4);
});

test('top question stays unless a candidate clearly beats it', () => {
  const now = 100000;
  const current = [{ q: 'How do you measure ROI today?', score: 4, shownAt: now - 5000 }];
  const keep = L.chooseQuestions(current, [{ q: 'What tools do you use?', score: 4 }], now);
  assert.equal(keep.topChanged, false);
  const swap = L.chooseQuestions(current, [{ q: 'Who signs off on budget?', score: 5 }], now);
  assert.equal(swap.topChanged, true);
  const pinned = L.chooseQuestions([{ ...current[0], pinned: true }], [{ q: 'Who signs off on budget?', score: 5 }], now);
  assert.equal(pinned.topChanged, false);
});

test('percentile and clock helpers', () => {
  assert.equal(L.percentile([100, 200, 300, 400], 50), 200);
  assert.equal(L.percentile([100, 200, 300, 400], 95), 400);
  assert.equal(L.formatClock(75000), '1:15');
});

test('jargonCandidates spots acronyms and model names in raw live text', () => {
  assert.deepEqual([...L.jargonCandidates('We run vLLM on A100s and our p99 TTFT is bad.')], ['vLLM', 'A100s', 'p99', 'TTFT']);
  assert.deepEqual([...L.jargonCandidates("Is it SOC2 Type II? We need a VPC's deploy, VPC again.")], ['SOC2', 'VPC'], 'roman numerals, possessives and repeats skipped');
  assert.deepEqual([...L.jargonCandidates('I think OK, the CEO said Q3, about 400 GPUs and 10x cost at 2,000 ms.')], [], 'everyday words and numbers with units skipped');
  assert.deepEqual([...L.jargonCandidates('we put it in pinecone')], [], 'lowercase names are left to the turn-end check');
  assert.deepEqual([...L.jargonCandidates('We tried Int8 on1 model in fp16')], ['Int8', 'fp16'], 'a half-heard "on one" is not jargon');
});

test('findQuestion picks the last real question and skips statements', () => {
  assert.equal(L.findQuestion('We run vLLM today. Does your appliance work with vLLM?'), 'Does your appliance work with vLLM?');
  assert.equal(L.findQuestion('We run about four hundred H100s. Latency spikes on long context.'), '');
  assert.equal(L.findQuestion('Is CXL 3.0 supported, or only 2.0?'), 'Is CXL 3.0 supported, or only 2.0?', 'a dot in a number does not split the question');
  assert.equal(L.findQuestion('Right?'), '', 'too short to be a real question');
  assert.equal(L.findQuestion('so we looked at pooling last year'), '', 'unpunctuated text needs a question opener');
  assert.equal(L.findQuestion('How much latency does pooling add'), 'How much latency does pooling add');
});

test('chunkDocs and rankChunks find the passage that answers a question', () => {
  const docs = [
    { name: 'one-pager.md', tag: 'team', text: '# Product\n\nLumora Pool shares memory over CXL.\n\n- Works with vLLM and TensorRT-LLM KV-cache offload\n- Adds roughly 200 to 300 nanoseconds of latency\n\nPricing: annual subscription per rack.' },
    { name: 'battlecard.md', tag: 'team', text: 'Vantage Fabric is software-only memory tiering over RDMA.' },
  ];
  const chunks = L.chunkDocs(docs, 60);
  assert.ok(chunks.length >= 3, 'splits into passages');
  assert.ok(chunks.every((c) => c.name && c.text), 'every passage keeps its file name');
  const top = L.rankChunks(chunks, 'Does it work with vLLM?', 2);
  assert.match(top[0].text, /vLLM/);
  assert.equal(top[0].name, 'one-pager.md');
  assert.match(L.rankChunks(chunks, 'How does it compare to Vantage Fabric?', 1)[0].name, /battlecard/);
  assert.equal(L.rankChunks(chunks, 'How are you doing today?', 3).length, 0, 'small talk matches nothing');
});

test('parseQuestions strips brackets the model puts around a question', () => {
  const out = L.parseQuestions('1. [What would a successful pilot need to show?] :: They asked about trials :: "try it before we commit" :: 4\n2. [guide] Who approves new vendors? :: Not covered :: "loop in our VP" :: 3');
  assert.equal(out[0].q, 'What would a successful pilot need to show?');
  assert.equal(out[1].q, 'Who approves new vendors?');
  assert.equal(out[1].guide, true);
});

test('freshQuestions drops repeats and the other side\'s own question', () => {
  const cands = [
    { q: 'What metrics do you track for inference performance, like latency?', score: 5 },
    { q: 'How do you handle PI redaction before embeddings?', score: 4 },
    { q: 'Who else reviews your infrastructure spend?', score: 4 },
  ];
  const seen = ['What metrics do you track for inference performance, like latency or tokens per dollar?'];
  const theirs = ['How do you handle PII redaction before embeddings?'];
  assert.deepEqual([...L.freshQuestions(cands, seen, theirs).map((x) => x.q)], ['Who else reviews your infrastructure spend?']);
  assert.equal(L.freshQuestions(cands, [], []).length, 3, 'nothing seen, nothing dropped');
});

test('chooseQuestions shows weak backups only when they clear minScore', () => {
  const now = 100000;
  const cands = [{ q: 'Who signs off on budget?', score: 5 }, { q: 'What tools do you use?', score: 3 }, { q: 'How do you measure success?', score: 4 }];
  assert.deepEqual([...L.chooseQuestions([], cands, now, { minScore: 4 }).list.map((x) => x.q)], ['Who signs off on budget?', 'How do you measure success?']);
  const weak = L.chooseQuestions([], [{ q: 'What tools do you use?', score: 2 }], now, { minScore: 4 }).list;
  assert.equal(weak.length, 1, 'the top question always shows, even if weak');
});
