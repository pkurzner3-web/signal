// Pure helpers shared by the app, the tests and the eval runner. No DOM, no network.
// Loaded in the browser as window.SignalLogic; tests and evals load it the same way in a sandbox.
(function (root) {
  'use strict';

  // ---------- Text ----------
  function tokens(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/[^a-z0-9'%$.\s-]+/g, ' ')
      .replace(/(\w)[.-]+(\s|$)/g, '$1$2')
      .split(/\s+/)
      .map((w) => w.replace(/^[-'.]+|[-'.]+$/g, ''))
      .filter(Boolean);
  }

  // Tokens with character offsets, used to map a quote back onto transcript text.
  function tokensWithOffsets(text) {
    const out = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(text))) {
      const t = tokens(m[0])[0];
      if (t) out.push({ t, start: m.index, end: m.index + m[0].length });
    }
    return out;
  }

  // Word error rate: (substitutions + deletions + insertions) / reference words.
  function wer(reference, hypothesis) {
    const r = Array.isArray(reference) ? reference : tokens(reference);
    const h = Array.isArray(hypothesis) ? hypothesis : tokens(hypothesis);
    if (!r.length) return { wer: h.length ? 1 : 0, errors: h.length, refWords: 0 };
    let prev = new Array(h.length + 1);
    for (let j = 0; j <= h.length; j++) prev[j] = j;
    for (let i = 1; i <= r.length; i++) {
      const cur = new Array(h.length + 1);
      cur[0] = i;
      for (let j = 1; j <= h.length; j++) {
        const cost = r[i - 1] === h[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      prev = cur;
    }
    const errors = prev[h.length];
    return { wer: errors / r.length, errors, refWords: r.length };
  }

  function similarity(a, b) {
    const A = new Set(tokens(a));
    const B = new Set(tokens(b));
    if (!A.size || !B.size) return 0;
    let both = 0;
    A.forEach((x) => { if (B.has(x)) both++; });
    return both / Math.min(A.size, B.size);
  }

  // ---------- Speaker blocks ----------
  // Builds display blocks from final words. Rules:
  // - a pause longer than pauseMs starts a new block
  // - a speaker change only splits at a sentence end or a short pause, so one sentence is never split
  // - fragments under 3 words with an unclear speaker merge into the next block
  const SENTENCE_END = /[.?!]["')\]]*$/;
  function buildBlocks(words, opts) {
    const o = Object.assign({ pauseMs: 1500, switchPauseMs: 400, fallbackSpeaker: null }, opts || {});
    const ws = (words || []).filter((w) => w && w.text);
    const blocks = [];
    let cur = null;
    let prev = null;
    for (const w of ws) {
      const known = w.speaker && w.speaker !== 'PENDING' ? w.speaker : null;
      const gap = prev && w.start != null && prev.end != null ? w.start - prev.end : 0;
      let start = !cur;
      let speaker = cur ? cur.speaker : known || o.fallbackSpeaker;
      if (cur && gap >= o.pauseMs) {
        start = true;
        speaker = known || cur.speaker;
      } else if (cur && known && known !== cur.speaker) {
        const sentenceDone = prev && SENTENCE_END.test(prev.text);
        if (sentenceDone || gap >= o.switchPauseMs || !cur.speaker) {
          start = true;
          speaker = known;
        }
      }
      if (start) {
        cur = { speaker, words: [], start: w.start != null ? w.start : null, end: null, unsure: !known };
        blocks.push(cur);
      } else if (!cur.speaker && known) {
        cur.speaker = known;
      }
      if (known) cur.unsure = false;
      cur.words.push(w.text);
      cur.end = w.end != null ? w.end : cur.end;
      prev = w;
    }
    // Merge unclear fragments forward, and same-speaker neighbours together.
    const merged = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const next = blocks[i + 1];
      if (next && b.words.length < 3 && b.unsure) {
        next.words = b.words.concat(next.words);
        next.start = b.start;
        continue;
      }
      const last = merged[merged.length - 1];
      if (last && last.speaker === b.speaker && b.start != null && last.end != null && b.start - last.end < o.pauseMs) {
        last.words = last.words.concat(b.words);
        last.end = b.end;
        continue;
      }
      merged.push(b);
    }
    return merged.map((b) => ({
      speaker: b.speaker || o.fallbackSpeaker,
      text: b.words.join(' '),
      start: b.start,
      end: b.end,
    }));
  }

  // Reuses punctuation and casing from the formatted transcript when it lines up word for word.
  function punctuateWords(words, transcript) {
    const t = String(transcript || '').trim().split(/\s+/).filter(Boolean);
    if (!words || !words.length || t.length !== words.length) return words || [];
    return words.map((w, i) => Object.assign({}, w, { text: t[i] }));
  }

  // ---------- Quotes back to transcript ----------
  // lines: [{ id, text }] newest last. Returns { id, start, end } or null.
  function findQuote(lines, quote) {
    const q = tokens(quote);
    if (!q.length) return null;
    let best = null;
    for (let li = lines.length - 1; li >= 0; li--) {
      const line = lines[li];
      const toks = tokensWithOffsets(line.text || '');
      if (!toks.length) continue;
      const n = Math.min(q.length, toks.length);
      for (let i = 0; i + n <= toks.length; i++) {
        let hit = 0;
        for (let k = 0; k < n; k++) if (toks[i + k].t === q[k] || q.includes(toks[i + k].t)) hit++;
        const score = hit / q.length;
        if (!best || score > best.score + 0.001) {
          best = { id: line.id, start: toks[i].start, end: toks[i + n - 1].end, score };
        }
      }
      if (best && best.score >= 0.95) break;
    }
    return best && best.score >= 0.6 ? { id: best.id, start: best.start, end: best.end } : null;
  }

  // ---------- Model output parsing ----------
  // Line format: 1. [guide] question :: why :: "quote" :: score
  function parseQuestions(text) {
    const out = [];
    String(text || '').split('\n').forEach((line) => {
      const m = line.match(/^\s*(\d)[.)]\s*(.+)$/);
      if (!m) return;
      let body = m[2].trim();
      const guide = /^\[guide\]\s*/i.test(body);
      body = body.replace(/^\[guide\]\s*/i, '');
      body = body.replace(/^\[([^\]]+)\](?=\s*(::|$))/, '$1'); // the model sometimes wraps the question itself in brackets
      const parts = body.split('::').map((p) => p.trim());
      const scoreRaw = parts.length >= 4 ? parts[3] : '';
      const score = Number((scoreRaw.match(/[1-5]/) || [])[0]) || 3;
      out.push({
        q: parts[0] || '',
        why: parts[1] || '',
        quote: (parts[2] || '').replace(/^["“]|["”]$/g, ''),
        score,
        guide,
      });
    });
    return out.filter((x) => x.q).slice(0, 3);
  }

  // Drops suggestions that repeat one already shown, asked or dismissed (seen), or that hand the
  // other side's own question back to them (theirs). The prompt asks for this too; this makes it certain.
  function freshQuestions(candidates, seen, theirs) {
    const old = (seen || []).filter(Boolean);
    const asked = (theirs || []).filter(Boolean);
    return (candidates || []).filter((c) => c && c.q
      && !old.some((s) => similarity(s, c.q) > 0.7)
      && !asked.some((s) => similarity(s, c.q) > 0.7));
  }

  // Keeps the top question stable: replace it only when a candidate clearly beats it.
  // Backups (everything after the top) need at least minScore, so a weak turn shows one question, not three.
  function chooseQuestions(current, candidates, nowMs, opts) {
    const o = Object.assign({ margin: 1, maxAgeMs: 45000, minScore: 0 }, opts || {});
    const top = current && current[0];
    const ranked = candidates.slice().sort((a, b) => b.score - a.score);
    let keepTop = false;
    if (top && !top.asked && !top.dismissed) {
      if (top.pinned) keepTop = true;
      else if (!ranked.length) keepTop = true;
      else if (ranked[0].score < top.score + o.margin && nowMs - (top.shownAt || 0) < o.maxAgeMs) keepTop = true;
    }
    const next = [];
    if (keepTop) next.push(top);
    const pinned = (current || []).filter((x) => x.pinned && x !== top && !x.asked && !x.dismissed);
    pinned.forEach((x) => next.push(x));
    for (const c of ranked) {
      if (next.length >= 3) break;
      if (next.length && c.score < o.minScore) continue;
      if (next.some((x) => similarity(x.q, c.q) > 0.7)) continue;
      next.push(c);
    }
    return { list: next.slice(0, 3), topChanged: !top || next[0] !== top };
  }

  // ---------- Answers from documents ----------
  // Returns the last question in a stretch of speech, or '' if there is none.
  // A sentence counts if it ends with "?", or has no end punctuation and opens like a question.
  const OPENER = /^(does|do|can|could|is|are|will|would|have|has|how|what|which|why|when|where|who)\b/i;
  function findQuestion(text) {
    // A dot inside a number ("CXL 3.0", "$1.5M") doesn't end a sentence.
    const sentences = String(text || '').match(/(?:[^.?!]|\.(?=\d))+[.?!]*/g) || [];
    for (let i = sentences.length - 1; i >= 0; i--) {
      const s = sentences[i].trim();
      if (tokens(s).length < 4) continue;
      if (/\?$/.test(s) || (!/[.!]$/.test(s) && OPENER.test(s))) return s;
    }
    return '';
  }

  const STOP = new Set(('a an the and or but if then so of to in on at for from by with about as into over under ' +
    'is are was were be been being do does did doing have has had having can could will would should may might must ' +
    'i you he she it we they me him her us them my your our their its this that these those there here ' +
    'what which who whom whose when where why how not no yes just also very really much many more most some any all ' +
    'get got make made like okay ok well sure right yeah um uh know think mean say said tell going want need use using ' +
    'work works working thing things way lot kind sort actually basically').split(' '));

  function contentTerms(text) {
    return tokens(text)
      .map((w) => w.replace(/'s$/, '').replace(/^(.{4,})s$/, '$1'))
      .filter((w) => w.length > 1 && !STOP.has(w));
  }

  // Splits documents into passages of about maxChars, on paragraph and sentence boundaries.
  function chunkDocs(docs, maxChars) {
    const max = maxChars || 700;
    const out = [];
    (docs || []).forEach((d) => {
      const paras = String(d.text || '').split(/\n\s*\n|\n(?=[#*-] )/).map((p) => p.trim()).filter(Boolean);
      let cur = '';
      const flush = () => { if (cur.trim()) out.push({ name: d.name, tag: d.tag, text: cur.trim() }); cur = ''; };
      paras.forEach((p) => {
        const pieces = p.length > max ? p.match(/[^.?!]+[.?!]*\s*/g) || [p] : [p];
        pieces.forEach((piece, i) => {
          if (cur && cur.length + piece.length > max) flush();
          cur += (cur && i === 0 ? '\n' : '') + piece;
        });
      });
      flush();
    });
    return out;
  }

  // Ranks passages by shared rare words with the query. Returns up to k passages with a score above 0.
  function rankChunks(chunks, query, k) {
    const q = Array.from(new Set(contentTerms(query)));
    if (!q.length || !chunks.length) return [];
    const sets = chunks.map((c) => new Set(contentTerms(c.text)));
    const n = chunks.length;
    const idf = {};
    q.forEach((t) => {
      const df = sets.filter((s) => s.has(t)).length;
      idf[t] = df ? Math.log(1 + n / df) : 0;
    });
    return chunks
      .map((c, i) => ({ c, score: q.reduce((sum, t) => sum + (sets[i].has(t) ? idf[t] : 0), 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, k || 5)
      .map((x) => Object.assign({}, x.c, { score: Math.round(x.score * 100) / 100 }));
  }

  // ---------- Jargon spotting (fast card trigger) ----------
  // Words that look like technical jargon even in a raw live transcript: acronyms and mixed case (VPC, SOC2,
  // vLLM, TensorRT) or letters mixed with digits (INT8, p99, A100). Everyday short words and plain numbers
  // with units are skipped. Product names in lowercase ("pinecone") are not caught: the turn-end check finds those.
  const EVERYDAY = new Set(('i im ive ill id ok okay ai api apis gpu gpus cpu cpus ceo cto cfo coo cro cmo vp svp evp ' +
    'us usa uk eu it hr pm am tv pc pr ui ux qa faq faqs roi kpi kpis b2b b2c saas sla slas mvp poc tbd asap fyi eod eta ' +
    'q1 q2 q3 q4 h1 h2 fy fy24 fy25 fy26 fy27 2d 3d 4k 5g aws gcp').split(' '));
  function jargonCandidates(text) {
    const out = [];
    const seen = new Set();
    for (const raw of String(text || '').split(/\s+/)) {
      const w = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').replace(/['’](s|m|re|ve|ll|d)$/i, '');
      if (w.length < 2 || w.length > 24) continue;
      const k = w.toLowerCase();
      if (EVERYDAY.has(k) || seen.has(k)) continue;
      if (/^\d+(st|nd|rd|th|s|x|k|m|b|am|pm|ms|s|gb|tb|mb|kb|pb|hz|ghz|mhz|w|kw|mw)?$/i.test(w)) continue; // numbers and units
      if (/^[IVX]+$/.test(w)) continue; // roman numerals (Type II)
      const caps = (w.match(/[A-Z]/g) || []).length;
      // letters with digits: INT8, A100, p99, fp16. Not "on1" (a half-heard "on one"): lowercase needs 2+ digits.
      const mixed = /[A-Za-z]/.test(w) && /\d/.test(w) && (caps >= 1 || (w.match(/\d/g) || []).length >= 2);
      if (caps >= 2 || mixed) { seen.add(k); out.push(w); }
    }
    return out;
  }

  // ---------- Stats ----------
  function percentile(values, p) {
    const v = (values || []).filter((x) => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const idx = Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1));
    return v[idx];
  }

  function backoffDelays(base, steps, jitter) {
    const out = [];
    for (let i = 0; i < steps; i++) {
      const d = base * Math.pow(2, i);
      out.push(Math.round(d * (1 - jitter + Math.random() * 2 * jitter)));
    }
    return out;
  }

  function formatClock(ms) {
    if (ms == null || ms < 0) return '0:00';
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  root.SignalLogic = { tokens, tokensWithOffsets, wer, similarity, buildBlocks, punctuateWords, findQuote, parseQuestions, freshQuestions, chooseQuestions, findQuestion, chunkDocs, rankChunks, percentile, backoffDelays, formatClock, jargonCandidates };
})(typeof window !== 'undefined' ? window : globalThis);
