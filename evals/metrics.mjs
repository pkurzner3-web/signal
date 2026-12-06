// Turns an exported Signal session plus gold files into metrics.
import { readFileSync } from 'node:fs';
import { loadLogic } from '../tests/load-logic.mjs';
const L = loadLogic();

const median = (v) => L.percentile(v, 50);
const round = (x, d = 3) => (x == null || !isFinite(x) ? null : Number(x.toFixed(d)));

// Final-text WER against the gold transcript.
export function finalWer(session, gold) {
  if (!gold || !gold.length) return null;
  const hyp = session.transcript.slice().sort((a, b) => (a.audioStartMs ?? a.t ?? 0) - (b.audioStartMs ?? b.t ?? 0)).map((x) => x.text).join(' ');
  return round(L.wer(gold.map((g) => g.text).join(' '), hyp).wer);
}

// Interim WER: how wrong the live text was compared with the final text of the same turn.
export function interimWer(session) {
  const scores = (session.partials || []).map((p) => {
    const interim = L.tokens(p.interim);
    const ref = L.tokens(p.final).slice(0, interim.length);
    return interim.length ? L.wer(ref, interim).wer : null;
  }).filter((x) => x != null);
  return scores.length ? round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
}

// Speaker-turn accuracy: share of gold turns whose majority app speaker maps to the right gold speaker.
export function speakerAccuracy(session, gold) {
  if (!gold || !gold.length) return null;
  const off = (session.meta && session.meta.audioOffsetMs) || 0;
  const rows = session.transcript.filter((x) => x.audioStartMs != null).map((x) => Object.assign({}, x, { audioStartMs: x.audioStartMs + off }));
  if (!rows.length) return null;
  const turnLetter = gold.map((g) => {
    const counts = {};
    rows.filter((r) => r.audioStartMs >= g.start - 600 && r.audioStartMs <= g.end + 300).forEach((r) => {
      const k = r.letter || r.speaker;
      counts[k] = (counts[k] || 0) + L.tokens(r.text).length;
    });
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : null;
  });
  const co = {};
  gold.forEach((g, i) => { const l = turnLetter[i]; if (!l) return; co[l] = co[l] || {}; co[l][g.speaker] = (co[l][g.speaker] || 0) + 1; });
  const map = {};
  Object.entries(co).forEach(([l, c]) => { map[l] = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; });
  const scored = gold.map((g, i) => turnLetter[i] && map[turnLetter[i]] === g.speaker).filter((x, i) => turnLetter[i]);
  const distinct = new Set(Object.values(map)).size;
  // If every turn got the same app label, the mapping is trivially "right" for one speaker only.
  const acc = scored.filter(Boolean).length / Math.max(1, scored.length);
  return round(distinct < new Set(gold.map((g) => g.speaker)).size ? Math.min(acc, 0.5) : acc);
}

// Moment coverage: was a relevant question or card shown within 15 s of each gold moment?
export function momentCoverage(session, moments, windowMs = 15000, offsetMs = 0) {
  if (!moments || !moments.length) return { coverage: null, medianSeconds: null, detail: [] };
  const shown = []
    .concat((session.questionsShown || []).map((q) => ({ at: q.at, text: [q.q, q.why].join(' ') })))
    .concat((session.cards || []).map((c) => ({ at: c.at, text: [c.term, c.what, c.here].join(' ') })))
    .concat((session.docAnswers || []).map((a) => ({ at: a.at, text: [a.question, a.answer].join(' ') })))
    .concat((session.notInDocs || []).map((a) => ({ at: a.at, text: [a.question, a.say].join(' ') })));
  const detail = moments.map((m) => {
    const t0 = m.time - offsetMs; // app times count from when streaming began, offsetMs into the file
    const hit = shown
      .filter((s) => s.at >= t0 && s.at <= t0 + windowMs)
      .filter((s) => m.keywords.some((k) => s.text.toLowerCase().includes(k.toLowerCase())))
      .sort((a, b) => a.at - b.at)[0];
    return { id: m.id, type: m.type, covered: Boolean(hit), seconds: hit ? round((hit.at - t0) / 1000, 1) : null };
  });
  const covered = detail.filter((d) => d.covered);
  return { coverage: round(covered.length / detail.length), medianSeconds: median(covered.map((d) => d.seconds)), detail };
}

// Term cards: for each technical term in the script ("term" moments, timed to when the word is spoken),
// did a concept card for it appear, and how many seconds after the word?
const simple = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\bii\b/g, '2').trim(); // "Type II" = "Type 2"
function cardMatches(card, term) {
  const t = simple(term);
  return [card.term, card.full, card.short].map(simple).filter(Boolean).some((c) => c === t || c.includes(t) || (c.length > 2 && t.includes(c)));
}
export function termCards(session, moments, offsetMs = 0, windowMs = 30000) {
  const terms = (moments || []).filter((m) => m.type === 'term');
  if (!terms.length) return { found: null, medianSeconds: null, detail: [] };
  const cards = session.cards || [];
  const detail = terms.map((m) => {
    const t0 = m.time - offsetMs;
    const hit = cards.filter((c) => cardMatches(c, m.term) && c.at >= t0 - 1000 && c.at <= t0 + windowMs).sort((a, b) => a.at - b.at)[0];
    return { term: m.term, found: Boolean(hit), seconds: hit ? round(Math.max(0, hit.at - t0) / 1000, 1) : null };
  });
  const found = detail.filter((d) => d.found);
  return { found: round(found.length / detail.length), medianSeconds: median(found.map((d) => d.seconds)), detail };
}

// Buyer's question to the rep ("doc_question" moments): did Signal answer from the docs, show Not in docs, or nothing?
// meta.expect.doc_question says which is right for the fixture's documents; a moment's own "expect" overrides it.
export function docQuestion(session, moments, offsetMs = 0, expect = null, windowMs = 30000) {
  const qs = (moments || []).filter((m) => m.type === 'doc_question');
  if (!qs.length) return null;
  const detail = qs.map((m) => {
    const t0 = m.time - offsetMs;
    const within = (a) => a.at >= t0 - 1000 && a.at <= t0 + windowMs;
    const ans = (session.docAnswers || []).filter(within).sort((a, b) => a.at - b.at)[0];
    const gap = (session.notInDocs || []).filter(within).sort((a, b) => a.at - b.at)[0];
    const first = [ans && { kind: 'answer', at: ans.at }, gap && { kind: 'not_in_docs', at: gap.at }].filter(Boolean).sort((a, b) => a.at - b.at)[0];
    return { question: m.term, outcome: first ? first.kind : 'none', seconds: first ? round(Math.max(0, first.at - t0) / 1000, 1) : null, right: (m.expect || expect) ? (first ? first.kind : 'none') === (m.expect || expect) : null };
  });
  return detail;
}

export function churnPerMinute(session) {
  const minutes = (session.meta.durationMs || 0) / 60000;
  return minutes > 0 ? round((session.topQuestionChanges || []).length / minutes, 2) : null;
}

export function latency(session) {
  const out = {};
  const rows = (session.latency && session.latency.run) || [];
  ['words', 'transcript', 'card_docs', 'card_ai', 'q_first', 'q_done'].forEach((m) => {
    const v = rows.filter((r) => r.metric === m).map((r) => r.ms);
    out[m + '_p50_ms'] = L.percentile(v, 50);
    out[m + '_p95_ms'] = L.percentile(v, 95);
  });
  return out;
}

export function reliability(session) {
  const s = session.stats || {};
  return {
    requests: s.requests || 0,
    errors: s.errors || 0,
    rate_limited: s.s429 || 0,
    backup_model: s.fallbacks || 0,
    error_rate: s.requests ? round((s.errors || 0) / s.requests) : 0,
  };
}

// Quality over quantity, measured without a judge:
// repeats (a question shown again later), echoes (the other side's own question handed back),
// cards for basics the rep already knows, cards dropped for arriving late, and items per minute.
const BASICS = (() => {
  try {
    const types = JSON.parse(readFileSync(new URL('../skills/index.json', import.meta.url), 'utf8')).meetingTypes;
    return Object.fromEntries(types.map((t) => [t.id, (t.basics || []).map(normTerm)]));
  } catch { return {}; }
})();
function normTerm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
const questionsIn = (text) => (String(text || '').match(/[^.?!]+\?/g) || []).map((x) => x.trim()).filter((x) => L.tokens(x).length >= 4);

export function quality(session) {
  const shown = session.questionsShown || [];
  const repeats = shown.filter((x, i) => shown.slice(0, i).some((p) => L.similarity(p.q, x.q) > 0.7)).length;
  const theirs = (session.transcript || []).filter((r) => r.speaker !== 'You' && r.t != null)
    .flatMap((r) => questionsIn(r.text).map((q) => ({ q, t: r.t })));
  const echoes = shown.filter((x) => theirs.some((h) => h.t <= x.at && L.similarity(h.q, x.q) > 0.7)).length;
  const basics = BASICS[(session.meta && session.meta.callType) || 'sales'] || [];
  const cards = session.cards || [];
  const basicCards = cards.filter((c) => basics.includes(normTerm(c.term))).length;
  const minutes = ((session.meta && session.meta.durationMs) || 0) / 60000;
  const answers = (session.docAnswers || []).length + (session.notInDocs || []).length;
  return {
    q_repeat_rate: shown.length ? round(repeats / shown.length) : null,
    q_echo_rate: shown.length ? round(echoes / shown.length) : null,
    basic_cards: basicCards,
    late_cards_dropped: session.lateCards == null ? null : session.lateCards,
    items_per_min: minutes > 0 ? round((shown.length + cards.length + answers) / minutes, 2) : null,
  };
}

export function computeMetrics(session, gold, moments, offsetMs, expect) {
  const off = offsetMs != null ? offsetMs : (session.meta && session.meta.audioOffsetMs) || 0;
  const cov = momentCoverage(session, moments, 15000, off);
  const tc = termCards(session, moments, off);
  const dq = docQuestion(session, moments, off, expect && expect.doc_question);
  const dqRight = dq && dq.filter((d) => d.right != null);
  return Object.assign(
    {
      final_wer: finalWer(session, gold),
      interim_wer: interimWer(session),
      speaker_accuracy: speakerAccuracy(session, gold),
      moment_coverage: cov.coverage,
      time_to_card_median_s: cov.medianSeconds,
      churn_per_min: churnPerMinute(session),
      questions_shown: (session.questionsShown || []).length,
      cards_shown: (session.cards || []).length,
      term_cards_found: tc.found,
      term_card_median_s: tc.medianSeconds,
      doc_question_right: dqRight && dqRight.length ? round(dqRight.filter((d) => d.right).length / dqRight.length) : null,
      doc_question_s: dq ? median(dq.map((d) => d.seconds).filter((x) => x != null)) : null,
    },
    quality(session),
    latency(session),
    reliability(session),
    { _moments: cov.detail, _terms: tc.detail, _doc_question: dq },
  );
}

// Averages numeric metrics across fixtures (ignores nulls).
export function aggregate(list) {
  const keys = new Set();
  list.forEach((m) => Object.keys(m).forEach((k) => { if (!k.startsWith('_') && typeof m[k] === 'number') keys.add(k); }));
  const out = {};
  keys.forEach((k) => {
    const v = list.map((m) => m[k]).filter((x) => typeof x === 'number' && isFinite(x));
    out[k] = v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  });
  return out;
}

export { L };
