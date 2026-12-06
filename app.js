// Signal: live meeting copilot. Browser side.
// Flow: audio -> AssemblyAI (live transcript) -> term map + Gemini (concept cards, questions, call notes).
// Pure helpers (blocks, quotes, parsing, stats) live in logic.js as window.SignalLogic.

(function () {
  'use strict';
  const L = window.SignalLogic;

  // ---------- Settings you can tweak ----------
  const CONFIG = {
    speechModel: 'assemblyai-stt-3-7-realtime', // AssemblyAI model that supports speaker labels
    turnMode: 'min_latency',                     // AssemblyAI end-of-turn speed: min_latency | balanced | max_accuracy
    keyterms: true,                              // send term-map words to AssemblyAI to improve accuracy on jargon
    youHintMs: 60000,                            // how long the "mark yourself as You" reminder stays up
    pauseMs: 1500,                               // a pause longer than this starts a new transcript block
    windowSeconds: 60,                           // recent conversation the AI sees for questions (hybrid mode)
    notesEverySeconds: 45,                       // how often call notes refresh
    questionDelayMs: 600,                        // wait after the other side stops before asking for questions
    midTurnQuestionGapMs: 15000,                 // during a long answer, refresh questions at most this often
    liveQuestionWords: 45,                       //   and only after about this many new words
    minWordsForConcepts: 5,
    liveConceptWords: 18,                        // during a long answer, check for new terms every ~18 new words
    liveConceptGapMs: 4000,                      //   but no more often than every 4 s
    jargonGapMs: 1500,                           // a new acronym or model name (VPC, SOC2, p99) asks for a card right away, at most every 1.5 s
    jargonContextWords: 14,                      //   sending at least the last 14 words with it
    cardMaxAgeMs: 10000,                         // drop an AI concept card that would show more than 10 s after the term was said
    visibleFeed: 4,                              // answers and concepts shown in the live feed before older ones fold away
    topMaxAgeMs: 45000,                          // the top question can be replaced after this long even without a better score
    backupMinScore: 4,                           // "Or ask" questions need this score (1 to 5) or better; the top one always shows
    maxAiPerMinute: 14,                          // request budget to stay under Gemini free-tier limits
    answerPassages: 5,                           // document passages sent with each question the other side asks
    answerChunkChars: 700,                       //   passage size in characters
    answerMaxAgeMs: 30000,                       //   drop an answer that would arrive later than this (the delayed tier)
    answerHoldMs: 45000,                         //   keep a fresh answer pinned as the next move until You reply, or this long
    newForMs: 10000,                             // items show a small New dot for this long
    keepCalls: 30,                               // past calls saved in this browser; the oldest go first
  };

  const params = new URLSearchParams(location.search);
  const MODEL_OVERRIDE = params.get('model') || undefined; // used by the eval runner to compare models
  const EVAL = params.has('eval');

  // ---------- State ----------
  const S = {
    passcode: '',
    running: false,
    mode: null, // 'live' | 'test'
    contextMode: 'hybrid',
    qGapMs: 8000,
    qQuality: 'fast',
    debug: false,
    meetingType: 'Sales call',
    purpose: null,        // what this call is for (Discovery, Qualification): picks the skills
    about: '',            // "About you": the rep's style and goals, used on every call
    types: [],
    type: null,
    skillTexts: {},
    activeSkills: [],
    skill: '',
    checklist: [],        // guide questions: { id, q, asked }
    sources: {},          // name -> { ws, node, stream, startWall, chunks }
    audioCtx: null,
    callStart: 0,
    turns: new Map(),     // key -> turn
    finals: [],           // finalized turns in order
    speakers: {},         // src -> { order: [letters], role: { letter: 'you' } }
    docs: [],             // { id, name, tag, text }: your-company docs (kept) and this-call docs (cleared at the end of a call)
    callWith: '',         // "Who's this call with?": links this call to past calls with the same account
    followUps: [],        // lines to close the loop on a past call with this account (from Prepare)
    callCtx: null,        // who the running call is with and its docs, saved with the call
    briefs: { other: '', ours: '' },
    glossary: [],
    matchers: [],
    shown: new Set(),
    cards: [],            // newest first
    known: [],            // terms the user marked "I know this"
    summary: '',
    notes: {},
    notesIndex: 0,
    notesAt: 0,
    notesBusy: false,
    signals: [],          // { type, label, lineId }
    recap: '',
    recapDoc: { summary: '', sections: {}, open: [] }, // what the Recap shows; the rep can edit it
    recapEdited: new Set(),                             // sections the rep changed by hand: never overwritten
    q: { ctl: null, lastAt: 0, timer: null, current: [], history: [], dismissed: [], inflight: false, seq: 0, changes: [], shown: [], feedback: [] },
    answers: { list: [], busy: false, pending: null, asked: [] }, // answers to the other side's questions, from documents
    chunks: null,
    cQueue: [],
    cBusy: false,
    cLastAt: 0,
    cSent: new Set(),     // jargon words already sent for a card this call
    glossaryNames: new Set(),
    coverQueue: [],
    coverTimer: null,
    talk: { you: 0, other: 0 },
    latRun: [],
    latAll: [],
    stats: { requests: 0, retries: 0, errors: 0, s429: 0, fallbacks: 0, gaveUp: 0 },
    reqTimes: [],
    aiPausedUntil: 0,
    chip: null,
    models: null,
    lastWordsAt: 0,
  };

  const $ = (id) => document.getElementById(id);
  const els = {};
  ('lock lockForm passcode lockMsg app liveDot liveTag liveClock meetingType talkBar talkLabel talkYou status startBtn testLabel testFile askBtn contextBtn contextCount docsBtn docCount ' +
   'contextMode qModel qGap debugToggle setupStatus logoutBtn stopBtn testAudio transcript transcriptEmpty sourceHint jumpLive questions qState ' +
   'youHint youHintClose nextMove altLabel feed feedState feedHistoryWrap feedHistoryCount feedHistory qHistoryWrap qHistory guideBlock guideDetails guideCount guideList nextDetails feedDetails recapDetails recapHint recapBody copyRecap ' +
   'debugBar latGrid modelInfo copyLog exportBtn drawer closeDrawer setupIntro purposeList purposeLabel noContext openContext contextDrawer closeContext aboutYou ' +
   'callsBtn callsMenu callList pastBar pastTitle pastWhen pastClose ' +
   'oursTitle oursHelp oursFiles oursList thisTitle thisHelp thisFiles thisList callWith callWithLabel pastHint prepareBtn prepareMsg otherBriefLabel otherBrief ourBriefLabel ourBrief checklistCount checklistText termCount termList')
    .split(' ').forEach((id) => { els[id] = $(id); });

  // ---------- Small helpers ----------
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const words = (s) => (String(s || '').trim().match(/\S+/g) || []).length;
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const now = () => performance.now();
  const lastWords = (s, k) => String(s || '').trim().split(/\s+/).slice(-k).join(' ');
  const sleep = (ms, signal) => new Promise((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(id); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
  const callMs = () => (S.callStart ? Date.now() - S.callStart : 0);

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function store(key, value) {
    try { localStorage.setItem('signal.' + key, JSON.stringify(value)); return true; } catch { return false; }
  }
  function load(key, fallback) {
    try { const v = localStorage.getItem('signal.' + key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  }

  // ---------- Status chip (header) ----------
  // One small message at a time. key lets a later success clear the matching message.
  function setChip(key, text, kind, ttlMs) {
    clearTimeout(S.chipTimer);
    S.chip = { key, text, kind };
    els.status.textContent = text;
    els.status.className = 'chip' + (kind ? ' ' + kind : '');
    els.status.hidden = false;
    if (ttlMs) S.chipTimer = setTimeout(() => clearChip(key), ttlMs);
  }
  function clearChip(key) {
    if (!S.chip || (key && S.chip.key !== key)) return;
    S.chip = null;
    els.status.hidden = true;
  }
  const info = (text) => setChip('info', text, 'info', 6000);
  const warn = (text) => setChip('warn', text, 'warn', 20000);

  // ---------- Network ----------
  async function api(path, body, opts) {
    opts = opts || {};
    const r = await fetch('/api/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-passcode': S.passcode },
      body: JSON.stringify(body || {}),
      signal: opts.signal,
    });
    if (!r.ok) {
      let msg = '';
      try { msg = (await r.json()).error; } catch { msg = r.statusText; }
      const err = new Error(msg || 'Error ' + r.status);
      err.status = r.status;
      if (r.status === 401 && /passcode/i.test(msg)) lockApp('Passcode changed or wrong. Enter it again.');
      throw err;
    }
    return opts.stream ? r : r.json();
  }

  // Request budget so bursts of cards, questions and notes stay under free-tier limits.
  function canSpend(priority) {
    const t = Date.now();
    S.reqTimes = S.reqTimes.filter((x) => t - x < 60000);
    if (priority !== 'high' && t < S.aiPausedUntil) return false;
    const limit = priority === 'high' ? CONFIG.maxAiPerMinute + 4 : CONFIG.maxAiPerMinute;
    return S.reqTimes.length < limit;
  }

  // AI requests: retry with backoff and jitter on busy or rate-limit errors; report backup-model use.
  async function ai(body, opts) {
    opts = opts || {};
    const delays = L.backoffDelays(500, 4, 0.3); // about 0.5 s, 1 s, 2 s, 4 s
    const payload = JSON.stringify(Object.assign({ model: MODEL_OVERRIDE }, body));
    for (let attempt = 0; ; attempt++) {
      let err = null;
      let retryable = false;
      try {
        S.stats.requests++;
        S.reqTimes.push(Date.now());
        const r = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-passcode': S.passcode },
          body: payload,
          signal: opts.signal,
        });
        if (r.ok) {
          clearChip('retry');
          const data = opts.stream ? null : await r.json();
          const fallback = opts.stream ? r.headers.get('x-fallback') === '1' : Boolean(data && data.fallback);
          if (fallback) {
            S.stats.fallbacks++;
            if (S.debug) setChip('backup', 'Using backup model', 'info', 60000);
          } else {
            clearChip('backup');
          }
          return opts.stream ? r : data;
        }
        let msg = '';
        try { msg = (await r.json()).error; } catch { msg = r.statusText; }
        err = new Error(msg || 'Error ' + r.status);
        err.status = r.status;
        if (r.status === 401 && /passcode/i.test(msg)) { lockApp('Passcode changed or wrong. Enter it again.'); throw err; }
        if (r.status === 429) S.stats.s429++;
        retryable = [429, 500, 502, 503, 504].includes(r.status);
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        if (e.status === 401) throw e;
        err = err || e;
        retryable = retryable || e instanceof TypeError; // network error
      }
      if (!retryable || attempt >= delays.length) {
        S.stats.errors++;
        if (retryable) {
          S.stats.gaveUp++;
          S.aiPausedUntil = Date.now() + 15000;
          setChip('retry', 'AI is busy. Pausing for 15 seconds.', 'warn', 15000);
        }
        renderLatency();
        throw err;
      }
      S.stats.retries++;
      setChip('retry', 'Retrying…', 'warn');
      await sleep(delays[attempt], opts.signal);
    }
  }

  // ---------- Passcode ----------
  async function unlock(passcode) {
    S.passcode = passcode;
    const status = await api('auth', {});
    store('passcode', passcode);
    els.lock.hidden = true;
    els.app.hidden = false;
    showSetup(status);
  }

  function lockApp(msg) {
    stopAll();
    S.passcode = '';
    store('passcode', '');
    els.app.hidden = true;
    closePanels();
    els.lock.hidden = false;
    els.lockMsg.textContent = msg || '';
  }

  function showSetup(st) {
    S.models = st.models;
    const line = (ok, text) => `<div class="${ok ? 'good' : 'bad'}">${ok ? '✓' : '✗'} ${escapeHtml(text)}</div>`;
    els.setupStatus.innerHTML =
      line(st.assemblyai, 'AssemblyAI key') +
      line(st.gemini && st.models, 'Gemini key' + (st.models ? ` (fast: ${st.models.fast}, smart: ${st.models.smart})` : '')) +
      (st.problem ? `<div class="bad">${escapeHtml(st.problem)}</div>` : '');
    els.modelInfo.textContent = st.models ? `Models: ${MODEL_OVERRIDE || st.models.fast} / ${MODEL_OVERRIDE || st.models.smart}` : '';
    if (st.problem) warn('Setup problem: ' + st.problem);
  }

  // ---------- Call types and skills ----------
  function otherLabel() { return (S.type && S.type.otherLabel) || 'Other side'; }
  function tagInfo(id) { return ((S.type && S.type.docTags) || []).find((t) => t.id === id) || { id, label: id, side: 'other' }; }
  function sideTag(side) { return ((S.type && S.type.docTags) || []).find((t) => t.side === side) || { label: side === 'ours' ? 'Our side' : 'Other side' }; }
  function noteCategories() { return (S.type && S.type.notes) || ['Key points', 'Next steps']; }

  async function loadTypes() {
    try {
      const idx = await (await fetch('/skills/index.json', { cache: 'no-store' })).json();
      S.types = idx.meetingTypes || [];
    } catch {
      S.types = [];
    }
    if (!S.types.length) S.types = [{ id: 'sales', label: 'Sales call', otherLabel: 'Prospect', docTags: [{ id: 'account', label: 'Account', side: 'other' }, { id: 'team', label: 'Team', side: 'ours' }], skills: [] }];
    els.meetingType.innerHTML = '';
    S.types.forEach((t) => {
      const o = document.createElement('option');
      o.value = t.id;
      o.textContent = t.label;
      els.meetingType.appendChild(o);
    });
    const saved = load('type', S.types[0].id);
    await applyType(S.types.some((t) => t.id === saved) ? saved : S.types[0].id);
  }

  async function applyType(id) {
    S.type = S.types.find((t) => t.id === id) || S.types[0];
    S.meetingType = S.type.label;
    els.meetingType.value = S.type.id;
    store('type', S.type.id);
    await Promise.all((S.type.skills || []).map(async (sk) => {
      if (S.skillTexts[sk.file] != null) return;
      try { S.skillTexts[sk.file] = await (await fetch('/skills/' + sk.file, { cache: 'no-store' })).text(); } catch { S.skillTexts[sk.file] = ''; }
    }));
    const purposes = S.type.purposes || [];
    const saved = load('purpose.' + S.type.id, '');
    setPurpose((purposes.find((x) => x.id === saved) || purposes[0] || {}).id, false);
    loadDocs();
    renderSetup();
    renderDocs();
    renderGuide();
    renderRecap();
    els.sourceHint.textContent = 'Use headphones on live calls';
  }

  // "What's this call for?" picks the skills (Discovery: technical discovery; Qualification: plus MEDDICC).
  function setPurpose(id, byUser) {
    const purposes = S.type.purposes || [];
    S.purpose = purposes.find((x) => x.id === id) || null;
    const files = (S.type.skills || []).map((sk) => sk.file);
    S.activeSkills = S.purpose ? S.purpose.skills.filter((f) => files.includes(f)) : (S.type.skills || []).filter((sk) => sk.on).map((sk) => sk.file);
    S.meetingType = S.type.label + (S.purpose ? ' (' + S.purpose.label.toLowerCase() + ')' : '');
    updateSkillText();
    if (!byUser) return;
    store('purpose.' + S.type.id, id);
    if (S.docs.length) { els.prepareMsg.textContent = "Changed what the call is for. Click Prepare for the call to update."; els.prepareMsg.dataset.state = ''; }
  }

  function updateSkillText() {
    S.skill = S.activeSkills.map((f) => S.skillTexts[f] || '').filter(Boolean).join('\n\n');
  }

  function renderSetup() {
    els.setupIntro.textContent = S.type.intro || '';
    els.purposeLabel.textContent = S.type.purposeLabel || "What's this call for?";
    els.purposeList.innerHTML = '';
    (S.type.purposes || []).forEach((pu) => {
      const row = document.createElement('label');
      row.className = 'skill';
      row.innerHTML = '<input type="radio" name="purpose"><span><span class="skill-name"></span><span class="skill-goal"></span></span>';
      const box = row.querySelector('input');
      box.value = pu.id;
      box.checked = S.purpose === pu;
      row.querySelector('.skill-name').textContent = pu.label;
      row.querySelector('.skill-goal').textContent = pu.hint || '';
      box.onchange = () => { if (box.checked) setPurpose(pu.id, true); };
      els.purposeList.appendChild(row);
    });
    els.purposeList.closest('section').hidden = !(S.type.purposes || []).length;
    els.aboutYou.placeholder = S.type.aboutPlaceholder || '';
    const ours = sideTag('ours');
    const other = sideTag('other');
    els.oursTitle.textContent = ours.section || ours.label;
    els.oursHelp.textContent = ours.sectionHint || ours.hint || '';
    els.thisTitle.textContent = other.section || other.label;
    els.thisHelp.textContent = other.sectionHint || other.hint || '';
    els.callWithLabel.textContent = S.type.withLabel || "Who's this call with?";
    els.callWith.placeholder = S.type.withPlaceholder || '';
    els.otherBriefLabel.textContent = sideTag('other').label + ' brief';
    els.ourBriefLabel.textContent = sideTag('ours').label + ' brief';
  }

  // ---------- Speakers ----------
  function spk(src) { return S.speakers[src] || (S.speakers[src] = { order: [], role: {} }); }
  function noteLetter(src, letter) {
    if (!letter || letter === 'PENDING') return false;
    const s = spk(src);
    if (s.order.includes(letter)) return false;
    s.order.push(letter);
    return true;
  }
  function isYou(src, letter) { return src === 'you' || Boolean(letter && spk(src).role[letter] === 'you'); }
  // 0 for You, then 1 to 4 for the other speakers in the order they first spoke.
  function speakerColor(src, letter) {
    if (isYou(src, letter)) return 0;
    const s = spk(src);
    const i = s.order.filter((l) => s.role[l] !== 'you').indexOf(letter);
    return i >= 0 ? (i % 4) + 1 : 1;
  }
  function canMapSpeakers(src) { return src !== 'you' && !S.sources.you; }
  function speakerName(src, letter) {
    if (src === 'you') return 'You';
    const s = spk(src);
    if (letter && s.role[letter] === 'you') return 'You';
    const hasYou = Object.values(s.role).includes('you');
    const others = s.order.filter((l) => s.role[l] !== 'you');
    const n = letter ? others.indexOf(letter) + 1 : 0;
    if (src === 'file' && !hasYou) return n > 0 ? 'Speaker ' + n : 'Speaker';
    return others.length > 1 && n > 0 ? otherLabel() + ' ' + n : otherLabel();
  }
  function toggleYou(src, letter) {
    if (!letter || !canMapSpeakers(src)) return;
    const s = spk(src);
    const was = s.role[letter] === 'you';
    s.role = {};
    if (!was) s.role[letter] = 'you';
    if (!was) {
      hideYouHint();
      // Questions this speaker asked were yours, not the other side's: drop any answers made for them.
      S.answers.list = S.answers.list.filter((a) => !(a.src === src && a.letter === letter));
      if (S.answers.pending && S.answers.pending.src === src && S.answers.pending.letter === letter) S.answers.pending = null;
      renderNext();
      renderFeed();
    }
    S.turns.forEach((t) => { if (t.src === src) renderTurn(t); });
    recomputeTalk();
    scheduleSave();
  }

  // ---------- "Mark yourself as You" reminder ----------
  // When speakers come from one audio feed (a test file or a shared tab without your mic), Signal can't tell
  // which speaker is you. Remind the user once, near the start, until they click their name.
  function youMarked() { return Object.values(S.speakers).some((s) => Object.values(s.role).includes('you')); }
  function maybeShowYouHint() {
    S.youHint = S.youHint || { shown: false, closed: false };
    if (S.youHint.shown || S.youHint.closed || youMarked()) return;
    S.youHint.shown = true;
    els.youHint.hidden = false;
    els.transcript.classList.add('needs-you');
    clearTimeout(S.youHintTimer);
    S.youHintTimer = setTimeout(hideYouHint, CONFIG.youHintMs);
  }
  function hideYouHint() {
    clearTimeout(S.youHintTimer);
    if (S.youHint) S.youHint.closed = true;
    els.youHint.hidden = true;
    els.transcript.classList.remove('needs-you');
  }

  // ---------- Guide questions ----------
  function renderGuide() {
    const list = S.checklist;
    els.guideBlock.hidden = !list.length;
    const asked = list.filter((x) => x.asked).length;
    els.guideCount.textContent = list.length ? `${asked} of ${list.length} asked` : '';
    els.guideList.innerHTML = '';
    list.forEach((item) => {
      const li = document.createElement('li');
      li.className = (item.asked ? 'asked' : '') + (item.past ? ' past' : '');
      li.innerHTML = '<span class="mark" aria-hidden="true"></span><span class="gq"></span>' + (item.past ? '<span class="tag">Last call</span>' : '');
      li.querySelector('.mark').textContent = item.asked ? '✓' : '';
      li.querySelector('.gq').textContent = item.q;
      li.title = item.asked ? 'Asked' : 'Not asked yet';
      els.guideList.appendChild(li);
    });
    els.checklistCount.textContent = list.length;
    els.checklistText.textContent = list.map((x) => '- ' + x.q).join('\n') || 'None found. Upload an interview guide or discovery checklist and click Prepare.';
  }
  const pendingGuide = () => S.checklist.filter((x) => !x.asked);
  // Questions to ask: lines that close the loop on a past call with this account come first.
  function setChecklist(base, followUps, asked) {
    const done = (q) => Boolean(asked && asked.has(norm(q)));
    S.checklist = (followUps || []).map((q, i) => ({ id: 'p' + (i + 1), q, asked: done(q), past: true }))
      .concat((base || []).map((q, i) => ({ id: 'g' + (i + 1), q, asked: done(q) })));
  }
  const baseChecklist = () => S.checklist.filter((x) => !x.past).map((x) => x.q);

  // Detects when You asked a guide question or a suggested question (batched every few seconds).
  function queueCoverage(t) {
    const youBlocks = (t.blocks || []).filter((b) => isYou(t.src, b.speaker));
    const anyMapped = S.sources.you || Object.values(spk(t.src).role).includes('you');
    let text = youBlocks.map((b) => b.text).join(' ');
    if (!anyMapped && S.mode === 'test') text = t.text; // nobody marked as You yet: count any speaker for guide questions
    if (words(text) < 4) return;
    S.coverQueue.push(text);
    clearTimeout(S.coverTimer);
    S.coverTimer = setTimeout(flushCoverage, 2500);
  }

  async function flushCoverage() {
    const said = S.coverQueue.splice(0).join(' ');
    const items = pendingGuide().map((x) => ({ id: x.id, q: x.q }))
      .concat(S.q.current.filter((x) => !x.asked).map((x) => ({ id: 'q' + x.id, q: x.q })));
    if (!said || !items.length) return;
    if (!canSpend('normal')) { S.coverQueue.unshift(said); S.coverTimer = setTimeout(flushCoverage, 4000); return; }
    try {
      const d = await ai({ mode: 'coverage', meetingType: S.meetingType, items, said });
      const hit = new Set(d.covered || []);
      if (!hit.size) return;
      S.checklist.forEach((x) => { if (hit.has(x.id)) x.asked = true; });
      renderGuide();
      let changed = false;
      S.q.current.forEach((x) => { if (hit.has('q' + x.id)) { x.asked = true; changed = true; } });
      if (changed) {
        S.q.current.filter((x) => x.asked).forEach((x) => S.q.history.unshift(x));
        S.q.current = S.q.current.filter((x) => !x.asked);
        renderQuestions(S.q.current, false);
        renderHistory();
      }
    } catch (e) {
      console.warn('coverage', e);
    }
  }

  // ---------- Audio capture ----------
  async function ensureAudio() {
    if (!S.audioCtx) {
      S.audioCtx = new AudioContext();
      await S.audioCtx.audioWorklet.addModule('/audio-worklet.js');
    }
    if (S.audioCtx.state === 'suspended') await S.audioCtx.resume();
    return S.audioCtx;
  }

  async function getToken() {
    const d = await api('token', {});
    return d.token;
  }

  function keyterms() {
    const out = [];
    S.glossary.forEach((g) => [g.term].concat(g.aliases || []).forEach((t) => {
      const s = String(t || '').trim();
      if (s.length > 1 && s.length <= 50 && !out.includes(s)) out.push(s);
    }));
    return out.slice(0, 100);
  }

  function wsUrl(token, labels, useKeyterms) {
    const p = new URLSearchParams({ token, speech_model: CONFIG.speechModel, sample_rate: '16000', encoding: 'pcm_s16le', mode: CONFIG.turnMode });
    if (labels) { p.set('speaker_labels', 'true'); p.set('max_speakers', '4'); }
    const kt = useKeyterms ? keyterms() : [];
    if (kt.length) p.set('keyterms_prompt', JSON.stringify(kt));
    // Testing only: a fake transcription server on this machine. Any other address is ignored.
    const asr = EVAL ? params.get('asr') || '' : '';
    const base = /^ws:\/\/(localhost|127\.0\.0\.1):\d+(\/|$)/.test(asr) ? asr : 'wss://streaming.assemblyai.com/v3/ws';
    return base + '?' + p.toString();
  }

  // Connects one audio source (mic, tab or file) to its own AssemblyAI session.
  function connectSource(name, sourceNode, token, labels, extra) {
    const ctx = S.audioCtx;
    const node = new AudioWorkletNode(ctx, 'pcm-sender');
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sourceNode.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);
    const src = Object.assign({ name, node, sourceNode, sink, ws: null, startWall: 0, chunks: 0 }, extra);
    S.sources[name] = src;

    const open = (useKeyterms) => {
      const ws = new WebSocket(wsUrl(token, labels, useKeyterms));
      ws.binaryType = 'arraybuffer';
      src.ws = ws;
      let begun = false;
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'Turn') onTurn(name, m);
        else if (m.type === 'Begin') begun = true;
        else if (m.type === 'Error') warn(`Transcription error: ${m.error || m.error_code}`);
      };
      ws.onclose = (ev) => {
        if (!S.running || S.sources[name] !== src) return;
        if (!begun && useKeyterms && keyterms().length) { open(false); return; } // retry without key terms
        if (ev.code !== 1000 && ev.code !== 1005) warn(`Transcription stopped for ${labelForSource(name)} (code ${ev.code}).`);
      };
    };
    open(CONFIG.keyterms);

    node.port.onmessage = (ev) => {
      src.chunks++;
      const ws = src.ws;
      if (!ws || ws.readyState !== 1) return;
      if (!src.startWall) {
        src.startWall = Date.now();
        if (name === 'file') S.audioOffsetMs = Math.round(els.testAudio.currentTime * 1000); // where in the file the stream began
      }
      if (!S.callStart) S.callStart = src.startWall;
      ws.send(ev.data);
    };
    return src;
  }

  function labelForSource(name) {
    return name === 'you' ? 'your mic' : name === 'file' ? 'the audio file' : 'the call tab';
  }

  async function startLive() {
    if (S.running) return;
    resetSession();
    setChip('start', 'Pick the call tab and tick “Share tab audio”', 'info');
    try {
      await ensureAudio();
      let tabStream = null;
      try {
        tabStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          selfBrowserSurface: 'exclude',
          systemAudio: 'include',
        });
        if (!tabStream.getAudioTracks().length) {
          tabStream.getTracks().forEach((t) => t.stop());
          tabStream = null;
          warn('No tab audio was shared. Continuing with your mic only.');
        }
      } catch {
        tabStream = null;
        warn('Tab sharing was skipped. Continuing with your mic only.');
      }
      let micStream = null;
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        micStream = null;
      }
      if (!tabStream && !micStream) throw new Error('Signal needs your mic or a shared tab to listen.');
      const token = await getToken(); // after the share dialog: the token only lasts 60 seconds
      clearChip('start');
      S.mode = 'live';
      S.running = true;
      if (micStream) connectSource('you', S.audioCtx.createMediaStreamSource(micStream), token, false, { stream: micStream });
      if (tabStream) {
        const audioOnly = new MediaStream(tabStream.getAudioTracks());
        connectSource('other', S.audioCtx.createMediaStreamSource(audioOnly), token, true, { stream: tabStream });
        tabStream.getAudioTracks()[0].addEventListener('ended', () => { if (S.running) stopAll('Tab sharing ended.'); });
      }
      els.sourceHint.textContent = micStream
        ? ['Mic is You', tabStream ? 'tab is ' + otherLabel() : ''].filter(Boolean).join(', ')
        : 'Click a speaker name to mark them as You';
      setRunningUi(true);
      seedFollowUp();
    } catch (e) {
      stopAll();
      warn(e.message || 'Could not start.');
    }
  }

  async function startTest(file) {
    if (S.running) return;
    resetSession();
    try {
      await ensureAudio();
      const token = await getToken();
      const audio = els.testAudio;
      if (audio.dataset.url) URL.revokeObjectURL(audio.dataset.url);
      const url = URL.createObjectURL(file);
      audio.dataset.url = url;
      audio.src = url;
      audio.hidden = false;
      if (!S.fileNode) S.fileNode = S.audioCtx.createMediaElementSource(audio);
      S.fileNode.disconnect();
      S.fileNode.connect(S.audioCtx.destination);
      S.mode = 'test';
      S.running = true;
      S.testFile = file.name;
      connectSource('file', S.fileNode, token, true, {});
      audio.onended = () => setTimeout(() => stopAll('Test file finished.'), 2500);
      setRunningUi(true);
      seedFollowUp();
      els.sourceHint.textContent = 'Click a speaker name to mark them as You';
      info('Test mode: playing ' + file.name);
      await audio.play();
    } catch (e) {
      stopAll();
      warn(e.message || 'Could not start test mode.');
    }
  }

  function stopAll(msg) {
    const wasRunning = S.running;
    S.running = false;
    Object.values(S.sources).forEach((src) => {
      try { src.node.port.onmessage = null; src.sourceNode.disconnect(src.node); } catch {}
      try { src.node.disconnect(); src.sink.disconnect(); } catch {}
      if (src.stream) src.stream.getTracks().forEach((t) => t.stop());
      const ws = src.ws;
      if (ws && ws.readyState === 1) {
        try { ws.send(JSON.stringify({ type: 'Terminate' })); } catch {}
        setTimeout(() => { try { ws.close(1000); } catch {} }, 3000);
      } else if (ws) {
        try { ws.close(1000); } catch {}
      }
    });
    S.sourcesUsed = Object.keys(S.sources);
    S.sources = {};
    if (S.mode === 'test') { try { els.testAudio.pause(); } catch {} }
    if (S.fileNode) { try { S.fileNode.disconnect(); S.fileNode.connect(S.audioCtx.destination); } catch {} }
    clearTimeout(S.q.timer);
    if (S.q.ctl) S.q.ctl.abort();         // nothing keeps "thinking" once the call is over
    els.qState.textContent = '';
    S.answers.pending = null;
    els.feedState.textContent = '';
    setRunningUi(false);
    if (wasRunning) {
      S.endedAt = Date.now();
      showEnded();
      info(msg || 'Stopped.');
      if (!S.callCtx) S.callCtx = currentCtx();
      saveCall();
      finishCall();
      clearThisCall();
    }
  }

  // Who this call is with and its documents, as they are now: saved with the call even after they're cleared.
  function currentCtx() { return { with: S.callWith.trim(), purpose: S.purpose ? S.purpose.label : '', docs: callDocs().map((d) => ({ name: d.name, tag: d.tag, text: d.text.slice(0, 10000) })) }; }

  // First Next move of a call with an account you've met before: close the loop on what was left open.
  function seedFollowUp() {
    const fu = S.checklist.find((x) => x.past && !x.asked);
    if (!fu || S.q.current.length) return;
    const now = Date.now();
    S.q.current = [{ id: fu.id, q: fu.q, why: '', guide: true, past: true, bornAt: now, shownAt: now }];
    renderQuestions(S.q.current, false);
  }

  // After the call, the recap is the job: fold Next move and the live feed away and bring the recap up.
  function showEnded() {
    const n = els.feed.querySelectorAll('.item').length + els.feedHistory.querySelectorAll('.item').length;
    els.nextDetails.open = false;
    els.feedDetails.open = false;
    els.feedState.textContent = n ? n + ' item' + (n === 1 ? '' : 's') : '';
    els.app.classList.add('ended');
    els.recapDetails.open = true;
    els.recapDetails.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function setRunningUi(on) {
    // The header never changes shape during a call: buttons that can't be used grey out in place.
    // Everything about the call itself (Live, Stop, talk time) sits in the Transcript header.
    els.startBtn.disabled = on;
    els.testFile.disabled = on;
    els.testLabel.classList.toggle('disabled', on);
    els.testLabel.setAttribute('aria-disabled', String(on));
    els.callsBtn.classList.toggle('disabled', on);
    els.callsBtn.setAttribute('aria-disabled', String(on));
    els.callsBtn.title = on ? 'Available after the call' : '';
    if (on) els.callsMenu.open = false;
    els.meetingType.disabled = on;
    els.stopBtn.hidden = !on;
    els.liveTag.hidden = !on;
    els.askBtn.hidden = !on;
    clearInterval(S.clockTimer);
    if (on) {
      const tick = () => { els.liveClock.textContent = L.formatClock(S.callStart ? Date.now() - S.callStart : 0); };
      tick();
      S.clockTimer = setInterval(tick, 1000);
    }
    if (on) { els.app.classList.remove('ended'); els.nextDetails.open = true; els.feedDetails.open = true; els.recapDetails.open = false; }
    if (!on && S.checklist.length) els.guideDetails.open = true;
    updateJump();
  }

  function resetSession() {
    if (S.saveTimer) saveCall(); // finish saving the call on screen before clearing it
    S.callId = null;
    els.pastBar.hidden = true;
    S.sourcesUsed = [];
    S.turns.clear();
    S.finals = [];
    S.speakers = {};
    S.callStart = 0;
    S.audioOffsetMs = 0;
    S.endedAt = 0;
    S.shown = startShown();
    S.cards = [];
    S.lateCards = 0;
    S.summary = '';
    S.notes = {};
    S.notesIndex = 0;
    S.notesAt = Date.now();
    S.signals = [];
    S.recap = '';
    S.recapDoc = { summary: '', sections: {}, open: [] };
    S.recapEdited = new Set();
    hideYouHint();
    S.youHint = { shown: false, closed: false };
    S.talk = { you: 0, other: 0 };
    S.latRun = [];
    S.stats = { requests: 0, retries: 0, errors: 0, s429: 0, fallbacks: 0, gaveUp: 0 };
    S.aiPausedUntil = 0;
    if (S.q.ctl) S.q.ctl.abort();
    S.q = { ctl: null, lastAt: 0, timer: null, current: [], history: [], dismissed: [], inflight: false, seq: 0, changes: [], shown: [], feedback: [] };
    S.answers = { list: [], busy: false, pending: null, asked: [] };
    renderFeed();
    S.cQueue = [];
    S.cSent = new Set();
    S.coverQueue = [];
    setChecklist(baseChecklist(), S.followUps);
    renderGuide();
    S.callCtx = currentCtx();
    els.transcript.innerHTML = '';
    renderFeed();
    renderQuestions([], false);
    renderHistory();
    els.qState.textContent = '';
    renderRecap();
    renderTalk();
    renderLatency();
  }

  // ---------- Transcript ----------
  // Interim text and final text are kept apart: interim is replaced whole on every update,
  // final text is never changed by later interim messages.
  function onTurn(srcName, m) {
    const key = srcName + ':' + m.turn_order;
    let t = S.turns.get(key);
    if (!t) {
      t = { key, src: srcName, final: false, partial: '', text: '', speaker: null, blocks: null, el: null, firstWall: Date.now(), partials: [], sampledAt: 0 };
      S.turns.set(key, t);
    }
    if (m.speaker_label && m.speaker_label !== 'PENDING') {
      t.speaker = m.speaker_label;
      if (noteLetter(srcName, m.speaker_label)) S.turns.forEach((x) => { if (x.src === srcName && x !== t) renderTurn(x); });
    }

    if (!m.end_of_turn) {
      if (t.final) return; // a late interim message never touches final text
      t.partial = (m.transcript || '').trim();
      const ws = m.words || [];
      const src = S.sources[srcName];
      if (ws.length && src && src.startWall && Date.now() - S.lastWordsAt > 1000) {
        const ms = Date.now() - (src.startWall + ws[ws.length - 1].end);
        if (ms > 0 && ms < 20000) { recordLat('words', ms); S.lastWordsAt = Date.now(); }
      }
      if (EVAL && t.partial && Date.now() - t.sampledAt >= 2000) { t.partials.push(t.partial); t.sampledAt = Date.now(); }
      renderTurn(t);
      if (t.partial) onPartial(t);
      return;
    }

    const raw = m.words || [];
    const ws = L.punctuateWords(raw, m.transcript || m.utterance);
    let changedLetters = false;
    ws.forEach((w) => { if (noteLetter(srcName, w.speaker)) changedLetters = true; });
    const blocks = L.buildBlocks(ws, { pauseMs: CONFIG.pauseMs, fallbackSpeaker: t.speaker });
    t.blocks = blocks.length ? blocks : [{ speaker: t.speaker, text: (m.transcript || m.utterance || '').trim(), start: null, end: null }];
    t.words = ws;
    t.text = t.blocks.map((b) => b.text).join(' ').trim();
    const first = !t.final;
    t.final = true;
    t.partial = '';
    if (changedLetters) S.turns.forEach((x) => { if (x.src === srcName && x !== t) renderTurn(x); });
    if (first) {
      t.wall = Date.now();
      const src = S.sources[srcName];
      if (raw.length && src && src.startWall) {
        const ms = Date.now() - (src.startWall + raw[raw.length - 1].end);
        if (ms > 0 && ms < 30000) recordLat('transcript', ms);
      }
      addTalk(t);
    }
    renderTurn(t);
    if (first && t.text) onFinalTurn(t);
  }

  function blockWall(t, b) {
    const src = S.sources[t.src];
    const startWall = (src && src.startWall) || t.startWall || 0;
    if (src && src.startWall) t.startWall = src.startWall;
    return b && b.start != null && startWall ? startWall + b.start : t.firstWall;
  }

  function renderTurn(t) {
    const text = t.final ? t.text : t.partial;
    if (!text) return;
    const intro = document.getElementById('transcriptEmpty');
    if (intro) intro.remove();
    if (!t.el) {
      t.el = document.createElement('div');
      els.transcript.appendChild(t.el);
    }
    const nearBottom = els.transcript.scrollHeight - els.transcript.scrollTop - els.transcript.clientHeight < 80;
    t.el.className = 'turn-group' + (t.final ? '' : ' interim');
    const parts = t.final ? t.blocks : [{ speaker: t.speaker, text: t.partial, start: null }];
    t.el.innerHTML = '';
    parts.forEach((part, i) => {
      const id = t.final ? t.key + '#' + i : t.key + '#p';
      const row = document.createElement('div');
      row.className = 'turn';
      row.dataset.line = id;
      const mappable = canMapSpeakers(t.src) && part.speaker;
      row.innerHTML = `<div class="meta"><${mappable ? 'button type="button"' : 'span'} class="who"></${mappable ? 'button' : 'span'}><span class="time"></span></div><p class="text"></p>`;
      const who = row.querySelector('.who');
      who.textContent = speakerName(t.src, part.speaker);
      who.classList.add(isYou(t.src, part.speaker) ? 'you' : 'other');
      row.classList.add('spk-' + speakerColor(t.src, part.speaker));
      if (mappable) {
        maybeShowYouHint();
        who.title = isYou(t.src, part.speaker) ? 'Click to unmark as You' : 'Click to mark this speaker as You';
        who.onclick = () => toggleYou(t.src, part.speaker);
      }
      row.querySelector('.time').textContent = S.callStart ? L.formatClock(blockWall(t, part) - S.callStart) : '';
      row.querySelector('.text').textContent = part.text;
      S.signals.filter((s) => s.lineId === id).forEach((s) => {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = (s.type === 'objection' ? 'Objection' : 'Competitor') + (s.label ? ': ' + s.label : '');
        row.querySelector('.text').appendChild(badge);
      });
      t.el.appendChild(row);
    });
    if (nearBottom) els.transcript.scrollTop = els.transcript.scrollHeight;
    updateJump();
  }

  function updateJump() {
    const away = els.transcript.scrollHeight - els.transcript.scrollTop - els.transcript.clientHeight > 120;
    els.jumpLive.hidden = !(S.running && away);
  }

  // All transcript lines, newest last, for quotes and traceability.
  function allLines() {
    const out = [];
    S.finals.forEach((t) => (t.blocks || []).forEach((b, i) => out.push({ id: t.key + '#' + i, text: b.text, t, b })));
    liveTail().forEach((t) => out.push({ id: t.key + '#p', text: t.partial, t, b: { speaker: t.speaker } }));
    return out;
  }
  function liveTail() {
    const out = [];
    S.turns.forEach((t) => { if (!t.final && t.partial) out.push(t); });
    return out;
  }
  function lineText(l) { return speakerName(l.t.src, l.b.speaker) + ': ' + l.text; }

  function recentWindow() {
    const cutoff = Date.now() - CONFIG.windowSeconds * 1000;
    const lines = allLines();
    let recent = lines.filter((l) => !l.t.final || (l.t.wall || 0) >= cutoff);
    if (recent.length < 4) recent = lines.slice(-4);
    return recent.map(lineText).join('\n');
  }
  function fullTranscript() { return allLines().map(lineText).join('\n'); }

  function locate(quote) {
    if (!quote) return null;
    return L.findQuote(allLines().map((l) => ({ id: l.id, text: l.text })), quote);
  }

  // Click a question or card to highlight where it came from.
  function trace(ref, quote) {
    const find = (r) => (r ? els.transcript.querySelector(`[data-line="${CSS.escape(r.id)}"]`) : null);
    if (!find(ref)) ref = locate(quote); // the line was live text when this was created; find it again
    if (!ref) return;
    const turn = S.turns.get(ref.id.split('#')[0]);
    if (turn) renderTurn(turn); // clears any earlier highlight
    const row = find(ref);
    if (!row) return;
    const p = row.querySelector('.text');
    const text = p.firstChild && p.firstChild.nodeType === 3 ? p.firstChild.nodeValue : p.textContent;
    const badges = Array.from(p.querySelectorAll('.badge'));
    p.innerHTML = escapeHtml(text.slice(0, ref.start)) + '<mark>' + escapeHtml(text.slice(ref.start, ref.end)) + '</mark>' + escapeHtml(text.slice(ref.end));
    badges.forEach((b) => p.appendChild(b));
    row.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    clearTimeout(S.traceTimer);
    S.traceTimer = setTimeout(() => {
      const mk = p.querySelector('mark');
      if (mk) mk.replaceWith(document.createTextNode(mk.textContent));
      p.normalize();
    }, 3000);
  }

  function onFinalTurn(t) {
    S.finals.push(t);
    scheduleSave();
    answerHandled(t);
    const t0 = now();
    conceptsFor(t, t0);
    answersFor(t, t0);
    maybeQuestions(t, t0);
    maybeNotes();
    queueCoverage(t);
  }

  // ---------- Talk time ----------
  function addTalk(t) {
    (t.words || []).forEach((w) => {
      const d = Math.max(0, (w.end || 0) - (w.start || 0));
      if (isYou(t.src, w.speaker || t.speaker)) S.talk.you += d; else S.talk.other += d;
    });
    renderTalk();
  }
  function recomputeTalk() {
    S.talk = { you: 0, other: 0 };
    S.finals.forEach((t) => ((t.words && t.words.length) ? t.words : (t.blocks || [])).forEach((w) => {
      const d = Math.max(0, (w.end || 0) - (w.start || 0));
      if (isYou(t.src, w.speaker || t.speaker)) S.talk.you += d; else S.talk.other += d;
    }));
    renderTalk();
  }
  function renderTalk() {
    const total = S.talk.you + S.talk.other;
    const anyYou = S.sources.you || (S.sourcesUsed || []).includes('you') || Object.values(S.speakers).some((s) => Object.values(s.role).includes('you'));
    els.talkBar.hidden = !(total > 0 && anyYou);
    if (!total) return;
    const pct = Math.round((S.talk.you / total) * 100);
    els.talkYou.style.width = pct + '%';
    els.talkLabel.textContent = `You ${pct}%`;
    els.talkBar.title = `Talk time: You ${pct}%, ${otherLabel()} ${100 - pct}%`;
  }

  // ---------- Live updates during long answers ----------
  function onPartial(t) {
    const t0 = now();
    glossaryCards(t.partial, t0, t.key + '#p');
    const n = words(t.partial);
    const unsent = n - (t.aiWords || 0);
    const fresh = unsent > 0 ? newJargon(lastWords(t.partial, unsent)) : [];
    if (fresh.length && Date.now() - S.cLastAt >= CONFIG.jargonGapMs) {
      // An acronym or model name: ask right away with the words around it. The words stay unsent, so the
      // regular check below (or the end of the turn) still sends them in full for anything this one missed.
      fresh.forEach((w) => S.cSent.add(norm(w)));
      S.cQueue.push({ text: lastWords(t.partial, Math.max(unsent, CONFIG.jargonContextWords)), t0 });
      pumpConcepts();
    } else if (unsent >= CONFIG.liveConceptWords && Date.now() - S.cLastAt >= CONFIG.liveConceptGapMs) {
      t.aiWords = n;
      S.cQueue.push({ text: lastWords(t.partial, unsent), t0 });
      pumpConcepts();
    }
    const counts = !isYou(t.src, t.speaker) || !otherSideActive();
    if (counts && n - (t.qWords || 0) >= CONFIG.liveQuestionWords && !S.q.inflight && Date.now() - S.q.lastAt >= CONFIG.midTurnQuestionGapMs) {
      t.qWords = n;
      runQuestions(t0);
    }
  }

  // Acronyms and model names not yet carded, sent or covered by the docs glossary
  function newJargon(text) {
    const docsCover = S.contextMode === 'hybrid' ? S.glossaryNames : new Set(); // glossary words already get an instant card
    return L.jargonCandidates(text).filter((w) => {
      const k = norm(w);
      const one = k.replace(/s$/, '');
      return ![k, one].some((x) => S.shown.has(x) || S.cSent.has(x) || docsCover.has(x));
    });
  }

  // ---------- Concept cards ----------
  function buildMatchers() {
    S.glossaryNames = new Set();
    S.matchers = S.glossary.map((g) => {
      const names = [g.term].concat(g.aliases || []).map((s) => String(s).trim()).filter((s) => s.length > 1);
      names.forEach((x) => S.glossaryNames.add(norm(x)));
      const acronymsOnly = names.every((n) => /^[A-Z0-9-]{2,6}$/.test(n));
      const re = new RegExp('(^|[^A-Za-z0-9])(' + names.map(escapeRe).join('|') + ')(?=$|[^A-Za-z0-9])', acronymsOnly ? '' : 'i');
      return { g, re };
    });
  }

  function glossaryCards(text, t0, lineId) {
    if (S.contextMode !== 'hybrid') return;
    for (const { g, re } of S.matchers) {
      const k = norm(g.term);
      if (S.shown.has(k)) continue;
      const m = re.exec(text);
      if (!m) continue;
      S.shown.add(k);
      const start = m.index + m[1].length;
      addCard({ term: g.term, full: g.full || '', short: g.short, what: g.explanation, here: g.why || '', tag: 'docs', quote: m[2], ref: lineId ? { id: lineId, start, end: start + m[2].length } : null });
      recordLat('card_docs', now() - t0);
    }
  }

  function conceptsFor(t, t0) {
    (t.blocks || []).forEach((b, i) => glossaryCards(b.text, t0, t.key + '#' + i));
    const n = words(t.text);
    const remaining = n - (t.aiWords || 0);
    if (remaining < CONFIG.minWordsForConcepts) return;
    t.aiWords = n;
    S.cQueue.push({ text: lastWords(t.text, remaining), t0 });
    pumpConcepts();
  }

  async function pumpConcepts() {
    if (S.cBusy || !S.cQueue.length) return;
    if (!canSpend('normal')) { setTimeout(pumpConcepts, 3000); return; }
    S.cBusy = true;
    S.cLastAt = Date.now();
    const batch = S.cQueue.splice(0);
    const t0 = batch[0].t0;
    try {
      // Basics are filtered here, not sent: a long "already explained" list made the AI skip real terms too.
      const basics = new Set(((S.type && S.type.basics) || []).map(norm));
      const known = Array.from(S.shown).filter((k) => !basics.has(k) || S.known.includes(k)).concat(S.contextMode === 'hybrid' ? S.glossary.map((g) => g.term) : []).slice(-300);
      const d = await ai({
        mode: 'concepts',
        contextMode: S.contextMode,
        meetingType: S.meetingType,
        otherLabel: otherLabel(),
        otherBrief: S.briefs.other,
        skill: S.skill,
        latest: batch.map((b) => b.text).join(' '),
        context: S.contextMode === 'full' ? fullTranscript() : recentWindow(),
        known,
      });
      for (const c of d.cards || []) {
        const k = norm(c.term);
        if (S.shown.has(k)) continue;
        // A card that would land long after the term was said is a distraction, not help: drop it.
        const said = batch.find((b) => norm(b.text).includes(k)) || batch[batch.length - 1];
        if (now() - said.t0 > CONFIG.cardMaxAgeMs) { S.lateCards = (S.lateCards || 0) + 1; continue; }
        S.shown.add(k);
        addCard({ term: c.term, full: c.full || '', short: c.short, what: c.what, here: c.here, tag: c.here ? 'call' : 'general', quote: c.quote || c.term, ref: locate(c.quote || c.term) });
        recordLat('card_ai', now() - t0);
      }
    } catch (e) {
      console.warn('concepts', e);
    } finally {
      S.cBusy = false;
      if (S.cQueue.length && S.running) pumpConcepts();
    }
  }

  // Terms never to explain: the ones you marked "I know this" plus the call type's basics (skills/index.json).
  function startShown() {
    return new Set(S.known.concat((S.type && S.type.basics) || []).map(norm));
  }

  function addCard(c) {
    c.at = callMs();
    c.born = Date.now();
    S.cards.unshift(c);
    renderFeed();
  }

  const TAGS = { call: 'From call', docs: 'From docs', general: 'General' };

  // The glanceable line: the model's short version, or the first few words of the longer one.
  function shortLine(c) {
    if (c.short) return c.short;
    const first = String(c.what || '').split(/(?<=[.;:])\s/)[0].replace(/[.;:]$/, '');
    const w = first.split(/\s+/);
    return w.length > 12 ? w.slice(0, 12).join(' ') + '…' : first;
  }

  function knowThis(c) {
    const k = norm(c.term);
    if (!S.known.includes(k)) { S.known.push(k); store('known', S.known.slice(-500)); }
    S.cards = S.cards.filter((x) => x !== c);
    S.q.feedback.push({ action: 'know', term: c.term, at: callMs() });
    renderFeed();
  }

  // Concept, collapsed (what a rep can take in at a glance):
  //   [Concept] CXL (Compute Express Link)        ▸
  //   Lets servers share one pool of memory       <- bold, the takeaway
  //   Here: they are evaluating it to cut cost    <- ties it to this call
  // Expanded adds only what's new: a longer explanation (skipped if it repeats the takeaway),
  // where it came from, and I know this.
  function conceptEl(c, compact) {
    const el = document.createElement('div');
    el.className = 'item concept' + (compact ? ' compact' : '') + (c.open ? ' open' : '');
    markNew(el, c.born, compact);
    el.innerHTML = '<div class="item-head"><span class="pill">Concept</span><button type="button" class="item-title term-name"></button>' +
      '<button type="button" class="chev" aria-expanded="false"></button></div><p class="item-main"></p><p class="here"></p>' +
      '<div class="item-more" hidden><p class="exp"></p><div class="item-foot"><span class="src"></span><button type="button" class="link know">I know this</button></div></div>';
    const name = el.querySelector('.term-name');
    name.textContent = c.term;
    const full = c.full && norm(c.full) !== norm(c.term) && !new RegExp('\\b' + escapeRe(c.full) + '\\b', 'i').test(c.term) ? c.full : '';
    if (full) {
      const sp = document.createElement('span');
      sp.className = 'full';
      sp.textContent = ' (' + full + ')';
      name.appendChild(sp);
    }
    name.title = c.ref || c.quote ? 'Show where this came up' : '';
    name.onclick = () => trace(c.ref, c.quote);
    const short = shortLine(c);
    el.querySelector('.item-main').textContent = short;
    const here = el.querySelector('.here');
    if (c.here && !compact) here.textContent = (c.tag === 'docs' ? 'Why it matters: ' : 'Here: ') + c.here; else here.remove();
    const exp = el.querySelector('.exp');
    const adds = c.what && L.similarity(c.what, short) < 0.5 && !String(c.what).startsWith(short.replace(/…$/, ''));
    if (adds) exp.textContent = c.what; else exp.remove();
    el.querySelector('.src').textContent = TAGS[c.tag] || '';
    el.querySelector('.know').onclick = () => knowThis(c);
    el.querySelector('.item-more').hidden = !c.open;
    const chev = el.querySelector('.chev');
    chev.textContent = c.open ? '▾' : '▸';
    chev.setAttribute('aria-expanded', String(Boolean(c.open)));
    chev.setAttribute('aria-label', (c.open ? 'Less about ' : 'More about ') + c.term);
    chev.title = c.open ? 'Less' : 'More';
    chev.onclick = () => { c.open = !c.open; S.q.feedback.push({ action: c.open ? 'expand' : 'collapse', term: c.term, at: callMs() }); renderFeed(); };
    return el;
  }

  // One feed for answers and concepts, newest first. Ask next stays pinned above it.
  function renderFeed() {
    const pinned = pinnedAnswer();
    const items = S.answers.list.filter((a) => !a.dismissed && a !== pinned).map((a) => ({ kind: 'answer', at: a.at, x: a }))
      .concat(S.cards.map((c) => ({ kind: 'concept', at: c.at, x: c })))
      .sort((a, b) => b.at - a.at);
    els.feed.innerHTML = '';
    els.feedHistory.innerHTML = '';
    if (!items.length) {
      els.feed.innerHTML = '<p class="empty-small">Answers to their questions and quick definitions show up here, newest first.</p>';
      els.feedHistoryWrap.hidden = true;
      return;
    }
    const el = (it, compact) => (it.kind === 'answer' ? answerEl(it.x, compact) : conceptEl(it.x, compact));
    items.slice(0, CONFIG.visibleFeed).forEach((it) => els.feed.appendChild(el(it, false)));
    const older = items.slice(CONFIG.visibleFeed);
    older.forEach((it) => els.feedHistory.appendChild(el(it, true)));
    els.feedHistoryWrap.hidden = !older.length;
    els.feedHistoryCount.textContent = older.length || '';
  }

  // ---------- Answers from documents ----------
  // When the other side asks a question, find the best passages in the uploaded documents
  // and ask the AI for a short answer the user can say. A question for the user that the documents
  // don't cover gets a "Not in docs" card with a line to hold the point; anything else gets no card.
  function docChunks() {
    if (!S.chunks) S.chunks = L.chunkDocs(companyDocs(), CONFIG.answerChunkChars); // answers come only from your company's docs
    return S.chunks;
  }

  function answersFor(t, t0) {
    if (!companyDocs().length || !S.running) return;
    (t.blocks || []).forEach((b, i) => {
      if (isYou(t.src, b.speaker)) return;
      const question = L.findQuestion(b.text);
      if (!question) return;
      if (S.answers.asked.some((q) => L.similarity(q, question) > 0.8)) return;
      const chunks = docChunks();
      const ranked = L.rankChunks(chunks, question + ' ' + b.text.slice(-300), chunks.length);
      // Small documents: send every passage, best match first. Large ones: only the best few
      // (or the opening passages when nothing matches, so the AI can still say it's not in the docs).
      const small = chunks.length <= CONFIG.answerPassages * 2;
      const passages = small ? ranked.concat(chunks.filter((c) => !ranked.some((r) => r.text === c.text))) : (ranked.length ? ranked : chunks).slice(0, CONFIG.answerPassages);
      if (!passages.length) return;
      S.answers.asked.push(question);
      S.answers.pending = { question, passages, t0, lineId: t.key + '#' + i, wall: Date.now(), src: t.src, letter: b.speaker };
      pumpAnswers();
    });
  }

  async function pumpAnswers() {
    if (S.answers.busy || !S.answers.pending) return;
    if (!canSpend('high')) { setTimeout(pumpAnswers, 2000); return; }
    const job = S.answers.pending;
    S.answers.pending = null;
    if (Date.now() - job.wall > CONFIG.answerMaxAgeMs) return pumpAnswers(); // too late to help
    S.answers.busy = true;
    els.feedState.textContent = 'checking your docs…';
    try {
      const d = await ai({
        mode: 'answer',
        meetingType: S.meetingType,
        otherLabel: otherLabel(),
        question: job.question,
        recent: recentWindow(),
        excerpts: job.passages.map((p) => ({ name: p.name, tag: tagInfo(p.tag).label, text: p.text })),
      }, { priority: 'high' });
      const ms = now() - job.t0;
      if ((d.answerable || d.notInDocs) && ms <= CONFIG.answerMaxAgeMs) {
        const q = L.findQuote(allLines().map((l) => ({ id: l.id, text: l.text })), job.question);
        if (isYou(job.src, job.letter)) return; // marked as You while the AI was answering: it was your own question
        const base = { question: job.question, src: job.src, letter: job.letter, at: callMs(), born: Date.now(), ms: Math.round(ms), ref: q || null };
        S.answers.list.unshift(d.answerable
          ? { ...base, answer: d.answer, source: d.source, support: d.support || '' }
          : { ...base, gap: true, answer: d.say, followUp: d.followUp || '' });
        recordLat('answer', ms);
        renderNext();
        renderFeed();
        setTimeout(() => { renderNext(); renderFeed(); }, CONFIG.answerHoldMs + 50); // it moves down to the feed
      }
    } catch (e) {
      console.warn('answer', e);
    } finally {
      S.answers.busy = false;
      els.feedState.textContent = '';
      if (S.answers.pending && S.running) pumpAnswers();
    }
  }

  // Answer: [Answer] their question (small), the answer to say (larger), the source file.
  // Not in docs: same shape, with a line that holds the point and a note that it goes to the recap.
  function answerEl(a, compact) {
    const el = document.createElement('div');
    el.className = 'item answer' + (a.gap ? ' gap' : '') + (compact ? ' compact' : '');
    markNew(el, a.born, compact);
    el.innerHTML = `<div class="item-head"><span class="pill">${a.gap ? 'Not in docs' : 'Answer'}</span><button type="button" class="item-title asked-q"></button></div><p class="item-main ans"></p>` +
      '<div class="item-foot"><span class="src"></span><button type="button" class="link dismiss">Dismiss</button></div>';
    const q = el.querySelector('.asked-q');
    q.textContent = a.question;
    q.title = 'Show where they asked this';
    q.onclick = () => trace(a.ref, a.question);
    el.querySelector('.ans').textContent = a.answer;
    const src = el.querySelector('.src');
    src.textContent = a.gap ? 'In your recap if still open' : 'Source: ' + a.source;
    if (a.support) src.title = '"' + a.support + '"';
    el.querySelector('.dismiss').onclick = () => {
      a.dismissed = true;
      S.q.feedback.push({ action: a.gap ? 'dismiss_not_in_docs' : 'dismiss_answer', q: a.question, at: callMs() });
      renderNext();
      renderFeed();
    };
    return el;
  }

  // ---------- Follow-up questions ----------
  function otherSideActive() { return Boolean(S.sources.other || S.sources.file); }

  function maybeQuestions(t, t0) {
    if (!S.running) return;
    const fromOther = !isYou(t.src, t.speaker);
    if (otherSideActive() ? !fromOther : words(t.text) < 6) return;
    clearTimeout(S.q.timer);
    const wait = Math.max(CONFIG.questionDelayMs, S.q.lastAt + S.qGapMs - Date.now());
    S.q.timer = setTimeout(() => runQuestions(t0), wait);
  }

  function askedList() {
    const yourLines = allLines().filter((l) => isYou(l.t.src, l.b.speaker)).slice(-8).map((l) => 'You asked: ' + l.text);
    const suggested = S.q.current.concat(S.q.history.slice(0, 12)).map((x) => (x.asked ? 'Asked: ' : 'Suggested: ') + x.q);
    const dismissed = S.q.dismissed.slice(-10).map((q) => 'Dismissed: ' + q);
    return yourLines.concat(suggested, dismissed);
  }

  // Questions to keep out of new suggestions: ones that left the list, were dismissed, or that the rep already asked.
  function seenQuestions() {
    const yours = allLines().filter((l) => isYou(l.t.src, l.b.speaker)).slice(-8).flatMap((l) => questionsIn(l.text));
    return S.q.history.map((x) => x.q).concat(S.q.dismissed, yours);
  }
  // The other side's own recent questions, so a suggestion never hands one back to them.
  function theirQuestions() {
    return allLines().filter((l) => !isYou(l.t.src, l.b.speaker)).slice(-8).flatMap((l) => questionsIn(l.text));
  }
  function questionsIn(text) {
    return (String(text || '').match(/[^.?!]+\?/g) || []).map((x) => x.trim()).filter((x) => words(x) >= 4);
  }

  async function runQuestions(t0, manual) {
    if (!manual && !S.running) return;
    if (!S.finals.length && !liveTail().length) return;
    if (!manual && !canSpend('high')) { S.q.timer = setTimeout(() => runQuestions(t0), 4000); return; }
    if (S.q.ctl) S.q.ctl.abort();
    const ctl = new AbortController();
    S.q.ctl = ctl;
    S.q.inflight = true;
    S.q.lastAt = Date.now();
    const start = t0 || now();
    const progressive = !S.q.current.length; // stream into an empty panel; otherwise swap when done to keep it stable
    els.qState.textContent = 'thinking…';
    try {
      const r = await ai({
        mode: 'questions',
        contextMode: S.contextMode,
        meetingType: S.meetingType,
        skill: S.skill,
        otherLabel: otherLabel(),
        otherBrief: S.briefs.other,
        ourBrief: S.briefs.ours,
        about: S.about,
        guide: pendingGuide().map((x) => x.q),
        summary: S.contextMode === 'full' ? '' : notesText(),
        recent: S.contextMode === 'full' ? fullTranscript() : recentWindow(),
        asked: askedList(),
        quality: S.qQuality,
      }, { stream: true, signal: ctl.signal, priority: 'high' });
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let text = '';
      let first = true;
      const seen = seenQuestions();
      const theirs = theirQuestions();
      if (progressive) renderQuestions([], true);
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = dec.decode(value, { stream: true });
        if (first && chunk.trim()) { recordLat('q_first', now() - start); first = false; }
        text += chunk;
        if (progressive) {
          const parsed = L.freshQuestions(L.parseQuestions(text), seen, theirs);
          if (parsed.length) renderQuestions(parsed, true);
        }
      }
      if (ctl.signal.aborted) return;
      recordLat('q_done', now() - start);
      const stamp = Date.now();
      const prev = S.q.current;
      // A question already on screen that comes back keeps its place (and its pin), instead of counting as new.
      const candidates = L.freshQuestions(L.parseQuestions(text), seen, theirs).map((c) => {
        const same = prev.find((p) => L.similarity(p.q, c.q) > 0.8);
        return same ? Object.assign(same, { score: Math.max(same.score || 0, c.score) }) : Object.assign(c, { id: ++S.q.seq, ref: locate(c.quote), shownAt: stamp });
      });
      const { list, topChanged } = L.chooseQuestions(prev, candidates, stamp, { maxAgeMs: CONFIG.topMaxAgeMs, minScore: CONFIG.backupMinScore });
      // A re-suggested question (same wording, new object) keeps its first-seen time, so it isn't marked New again.
      list.forEach((x) => {
        const seen = prev.concat(S.q.history).find((p) => p !== x && L.similarity(p.q, x.q) > 0.8);
        x.bornAt = seen ? (seen.bornAt || seen.shownAt) : (x.bornAt || x.shownAt);
      });
      prev.filter((x) => !list.includes(x)).forEach((x) => S.q.history.unshift(x));
      S.q.history = S.q.history.slice(0, 30);
      if (topChanged && list.length) S.q.changes.push(callMs());
      list.filter((x) => !prev.includes(x)).forEach((x) => S.q.shown.push({ id: x.id, q: x.q, why: x.why, quote: x.quote, score: x.score, guide: x.guide, at: callMs() }));
      S.q.current = list;
      renderQuestions(list, false);
      renderHistory();
      els.qState.textContent = '';
    } catch (e) {
      if (e.name === 'AbortError') return;
      els.qState.textContent = '';
      if (!S.chip || S.chip.key !== 'retry') warn('Questions failed: ' + e.message);
      renderQuestions(S.q.current, false);
    } finally {
      if (S.q.ctl === ctl) { S.q.inflight = false; els.qState.textContent = ''; }
    }
  }

  // ---------- Next move ----------
  // One pinned cell says what to do now: answer the question they just asked (from your docs),
  // or ask the best next question. Other questions sit under it, one line each.
  function pinnedAnswer() {
    const a = S.answers.list.find((x) => !x.dismissed);
    if (!a || a.handled || Date.now() - (a.born || 0) > CONFIG.answerHoldMs) return null;
    return a;
  }

  // You replied (a real sentence, not "mm-hmm"): the answer has done its job and moves to the feed.
  function answerHandled(t) {
    const a = pinnedAnswer();
    if (!a) return;
    const replied = (t.blocks || []).some((b) => isYou(t.src, b.speaker) && words(b.text) >= 5 && (blockWall(t, b) || 0) > a.born);
    if (!replied) return;
    a.handled = true;
    renderNext();
    renderFeed();
  }

  function renderQuestions(list, streaming) {
    S.q.view = { list, streaming };
    renderNext();
  }

  function renderNext() {
    const view = S.q.view || { list: S.q.current, streaming: false };
    const list = view.list || [];
    const streaming = view.streaming;
    const ans = pinnedAnswer();
    els.nextMove.innerHTML = '';
    els.questions.innerHTML = '';
    els.questions.classList.toggle('streaming', streaming);
    els.nextMove.classList.toggle('streaming', streaming && !ans);
    let alts = list;
    if (ans) {
      els.nextMove.appendChild(answerEl(ans, false));
    } else if (list.length) {
      els.nextMove.appendChild(questionEl(list[0], !streaming, true));
      alts = list.slice(1);
    } else {
      els.nextMove.innerHTML = streaming
        ? '<p class="empty-small">Thinking…</p>'
        : `<p class="empty-small">Your next question, or how to answer theirs, appears here when the ${otherLabel().toLowerCase()} stops talking.</p>`;
    }
    alts.forEach((item) => els.questions.appendChild(questionEl(item, !streaming)));
    els.altLabel.hidden = !alts.length;
    els.altLabel.textContent = ans ? 'Then ask' : 'Or ask';
  }

  // Small static dot on anything that arrived in the last few seconds. No motion; a timer removes it.
  function markNew(el, born, skip) {
    if (skip || !born || Date.now() - born >= CONFIG.newForMs) return;
    el.classList.add('is-new');
    el.dataset.born = born;
  }
  setInterval(() => {
    document.querySelectorAll('.is-new').forEach((e) => { if (Date.now() - Number(e.dataset.born) >= CONFIG.newForMs) e.classList.remove('is-new'); });
  }, 1000);

  function questionEl(item, withActions, lead) {
    const el = document.createElement('div');
    el.className = 'q' + (item.guide ? ' from-guide' : '') + (item.pinned ? ' pinned' : '') + (lead ? ' lead' : '');
    if (withActions) markNew(el, item.bornAt || item.shownAt);
    const why = (item.pinned ? 'Pinned. ' : '') + ((item.past ? 'Open from your last call with ' + (S.callCtx && S.callCtx.with || 'them') : item.guide ? 'From your questions to ask' + (item.why ? ': ' + item.why : '') : item.why) || '');
    if (lead) {
      // Same shape as an answer: [Ask] why now (small), then the question to say (bold).
      el.innerHTML = '<div class="item-head"><span class="pill">Ask</span><span class="ctx"></span></div><button type="button" class="qtext"></button>';
      el.querySelector('.ctx').textContent = why;
    } else {
      el.innerHTML = '<button type="button" class="qtext"></button><div class="why"></div>';
      el.querySelector('.why').textContent = why;
      el.title = why;
    }
    const qt = el.querySelector('.qtext');
    qt.textContent = item.q;
    qt.title = item.ref || item.quote ? 'Show what this builds on' : '';
    qt.onclick = () => trace(item.ref, item.quote);
    if (withActions) {
      const actions = document.createElement('div');
      actions.className = 'q-actions';
      actions.innerHTML = '<button type="button" class="link pin"></button><button type="button" class="link dismiss">Dismiss</button>';
      const pin = actions.querySelector('.pin');
      pin.textContent = item.pinned ? 'Unpin' : 'Pin';
      pin.onclick = () => {
        item.pinned = !item.pinned;
        S.q.feedback.push({ action: item.pinned ? 'pin' : 'unpin', q: item.q, at: callMs() });
        if (item.pinned) S.q.current = [item].concat(S.q.current.filter((x) => x !== item));
        renderQuestions(S.q.current, false);
      };
      actions.querySelector('.dismiss').onclick = () => {
        item.dismissed = true;
        S.q.dismissed.push(item.q);
        S.q.feedback.push({ action: 'dismiss', q: item.q, at: callMs() });
        S.q.current = S.q.current.filter((x) => x !== item);
        renderQuestions(S.q.current, false);
      };
      el.appendChild(actions);
    }
    return el;
  }

  function renderHistory() {
    els.qHistory.innerHTML = '';
    const items = S.q.history.filter((x) => !x.dismissed);
    els.qHistoryWrap.hidden = !items.length;
    items.forEach((item) => {
      const el = questionEl(Object.assign({}, item, { pinned: false }), false);
      el.querySelector('.why').textContent = item.asked ? 'Asked' : '';
      if (item.asked) el.classList.add('asked');
      els.qHistory.appendChild(el);
    });
  }

  // ---------- Call notes, signals and recap ----------
  function notesText() {
    const d = S.recapDoc;
    const parts = [d.summary];
    Object.keys(d.sections).forEach((k) => { if ((d.sections[k] || []).length) parts.push(k + ': ' + d.sections[k].join('; ')); });
    return parts.filter(Boolean).join('\n');
  }

  async function maybeNotes(force) {
    if (S.notesBusy) return;
    if (!force && Date.now() - S.notesAt < CONFIG.notesEverySeconds * 1000) return;
    if (S.finals.length - S.notesIndex < (force ? 1 : 2)) return;
    if (!force && !canSpend('normal')) return;
    S.notesBusy = true;
    const upTo = S.finals.length;
    try {
      const lines = [];
      S.finals.slice(S.notesIndex, upTo).forEach((t) => (t.blocks || []).forEach((b, i) => lines.push(speakerName(t.src, b.speaker) + ': ' + b.text)));
      const d = await ai({
        mode: 'notes',
        meetingType: S.meetingType,
        otherLabel: otherLabel(),
        categories: noteCategories(),
        previous: S.summary,
        previousNotes: S.notes,
        transcript: lines.join('\n'),
      });
      S.summary = d.summary || S.summary;
      S.notes = d.notes || S.notes;
      updateRecap({ summary: S.summary, sections: S.notes });
      S.notesIndex = upTo;
      S.notesAt = Date.now();
      let keyMoment = false;
      (d.signals || []).forEach((sg) => {
        const ref = locate(sg.quote);
        if (!ref || S.signals.some((x) => x.lineId === ref.id && x.type === sg.type)) return;
        S.signals.push({ type: sg.type, label: sg.label, lineId: ref.id, at: callMs() });
        keyMoment = true;
        const t = S.turns.get(ref.id.split('#')[0]);
        if (t) renderTurn(t);
      });
      renderRecap();
      if (keyMoment && S.running && !S.q.inflight) runQuestions(now()); // an objection or competitor is a key moment
    } catch (e) {
      console.warn('notes', e);
    } finally {
      S.notesBusy = false;
    }
  }

  // ---------- Recap: summary, call notes and open questions in one editable place ----------
  // Fills in during the call, is rewritten once after it, and every line can be edited inline.
  // A section the rep edited is never overwritten by the AI.
  const RECAP_PLACEHOLDER = { title: 'Named after the call. Click to name it yourself.', summary: 'A short summary appears here.', open: 'Filled in after the call.' };
  const ONE_LINE = ['title', 'summary']; // edited as a line of text, not bullets

  // Call name first: the AI suggests one after the call; the rep can rename it, and it labels the call in Past calls.
  function recapKeys() { return ['title', 'summary'].concat(noteCategories(), ['open']); }
  function recapTitle(k) { return k === 'title' ? 'Call name' : k === 'summary' ? 'Summary' : k === 'open' ? 'Open questions' : k; }
  function recapItems(k) { return k === 'open' ? S.recapDoc.open : S.recapDoc.sections[k] || []; }

  function updateRecap(next) {
    const d = S.recapDoc;
    if (next.summary != null && !S.recapEdited.has('summary')) d.summary = next.summary;
    noteCategories().forEach((c) => { if (next.sections && next.sections[c] && !S.recapEdited.has(c)) d.sections[c] = next.sections[c].slice(); });
    if (next.open && !S.recapEdited.has('open')) d.open = next.open.slice();
    if (next.title && !S.recapEdited.has('title')) d.title = next.title;
    renderRecap();
  }

  function buildRecap() {
    els.recapBody.innerHTML = '';
    els.recapBody.dataset.type = S.type ? S.type.id : '';
    recapKeys().forEach((k) => {
      const sec = document.createElement('div');
      sec.className = 'recap-sec';
      const h = document.createElement('h3');
      h.textContent = recapTitle(k);
      const ed = document.createElement(ONE_LINE.includes(k) ? 'p' : 'ul');
      ed.className = 'rc-edit' + (k === 'title' ? ' rc-title' : '');
      ed.contentEditable = 'true';
      ed.spellcheck = true;
      ed.dataset.key = k;
      ed.dataset.placeholder = RECAP_PLACEHOLDER[k] || 'Nothing yet. Click to add.';
      ed.setAttribute('aria-label', recapTitle(k) + ', editable');
      ed.addEventListener('focus', () => {
        if (!ONE_LINE.includes(k) && !ed.querySelector('li')) { // typing into an empty list starts a bullet
          ed.innerHTML = '<li><br></li>';
          const r = document.createRange(); r.setStart(ed.firstChild, 0); r.collapse(true);
          const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        }
      });
      ed.addEventListener('input', () => {
        S.recapEdited.add(k);
        if (k === 'title') {
          S.recapDoc.title = ed.innerText.replace(/\s+/g, ' ').trim();
          if (!els.pastBar.hidden) els.pastTitle.textContent = S.recapDoc.title || callTitle({ meetingType: S.meetingType });
        } else if (k === 'summary') S.recapDoc.summary = ed.innerText.trim();
        else {
          const items = Array.from(ed.childNodes).map((n) => n.textContent.trim()).filter(Boolean);
          if (k === 'open') S.recapDoc.open = items; else S.recapDoc.sections[k] = items;
        }
        S.recap = recapText();
        renderRecapHint();
        scheduleSave();
      });
      if (k === 'title') {
        ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.blur(); } }); // a name is one line
        ed.addEventListener('blur', () => { saveCall(); renderCalls(); });
      }
      ed.addEventListener('blur', () => fillRecap(k, ed)); // tidy stray text into bullets
      sec.append(h, ed);
      els.recapBody.appendChild(sec);
    });
  }

  function fillRecap(k, ed) {
    if (ed.contains(document.activeElement)) return; // never rewrite what the rep is typing in
    if (ONE_LINE.includes(k)) { ed.textContent = S.recapDoc[k] || ''; return; }
    ed.innerHTML = recapItems(k).map((x) => '<li>' + escapeHtml(x) + '</li>').join('');
  }

  function renderRecap() {
    if (els.recapBody.dataset.type !== (S.type ? S.type.id : '')) buildRecap();
    els.recapBody.querySelectorAll('.rc-edit').forEach((ed) => fillRecap(ed.dataset.key, ed));
    renderRecapHint();
  }

  function renderRecapHint(text) {
    if (text) { els.recapHint.textContent = text; return; }
    const cats = noteCategories();
    const filled = cats.filter((c) => recapItems(c).length).length;
    els.recapHint.textContent = S.endedAt ? 'Edit, then copy' : filled ? `${filled} of ${cats.length} filled` : 'Fills in as the call goes';
  }

  function recapText() {
    const d = S.recapDoc;
    const out = ['Summary', d.summary || 'None noted', ''];
    noteCategories().forEach((c) => { out.push(c); const xs = recapItems(c); out.push(...(xs.length ? xs.map((x) => '- ' + x) : ['None noted']), ''); });
    out.push('Open questions', ...(d.open.length ? d.open.map((x) => '- ' + x) : ['None noted']));
    return out.join('\n');
  }

  async function finishCall() {
    if (S.finals.length < 2) return;
    await maybeNotes(true);
    renderRecapHint('Writing the recap…');
    try {
      const answered = S.answers.list.filter((a) => !a.gap).map((a) => a.question);
      const notInDocs = S.answers.list.filter((a) => a.gap).map((a) => a.followUp || a.question);
      const d = await ai({
        mode: 'recap',
        meetingType: S.meetingType,
        callWith: (S.callCtx && S.callCtx.with) || '',
        otherLabel: otherLabel(),
        categories: noteCategories(),
        notes: S.recapDoc.sections,
        summary: S.recapDoc.summary,
        theirQuestions: S.answers.asked,
        docAnswered: answered,
        notInDocs,
        transcript: fullTranscript(),
      });
      updateRecap({ title: d.title, summary: d.summary, sections: d.notes, open: d.openQuestions || [] });
      S.recapDoc.done = true; // the end-of-call recap, not just the running notes
      S.recap = recapText();
      renderRecapHint();
      saveCall();
      renderCalls();
      if (!els.pastBar.hidden && S.recapDoc.title) els.pastTitle.textContent = S.recapDoc.title;
    } catch (e) {
      renderRecapHint('Recap failed: ' + e.message);
    }
  }

  async function copyText(text, done) {
    try {
      await navigator.clipboard.writeText(text);
      info(done);
    } catch {
      warn('Could not copy. Your browser blocked the clipboard.');
    }
  }

  // ---------- Latency and debug ----------
  const METRICS = [
    ['words', 'Words on screen'],
    ['transcript', 'Final text'],
    ['card_docs', 'Card from docs'],
    ['card_ai', 'Card from AI'],
    ['answer', 'Answer from docs'],
    ['q_first', 'Questions start'],
    ['q_done', 'Questions done'],
  ];

  function recordLat(metric, ms) {
    const row = { at: new Date().toISOString(), metric, ms: Math.round(ms), mode: S.contextMode };
    S.latRun.push(row);
    S.latAll.push(row);
    if (S.latAll.length > 5000) S.latAll.shift();
    renderLatency();
  }

  function fmt(ms) { return ms == null ? '–' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'; }

  function renderLatency() {
    if (!S.debug) return;
    const st = S.stats;
    els.latGrid.innerHTML = METRICS.map(([key, label]) => {
      const vals = S.latRun.filter((x) => x.metric === key).map((x) => x.ms);
      return `<span>${label} <b>${fmt(L.percentile(vals, 50))}</b> / <b>${fmt(L.percentile(vals, 95))}</b></span>`;
    }).join('') +
      `<span class="hint">p50 / p95 this run</span>` +
      `<span>Requests <b>${st.requests}</b>, retries <b>${st.retries}</b>, rate limited <b>${st.s429}</b>, backup model <b>${st.fallbacks}</b>, errors <b>${st.errors}</b></span>`;
  }

  async function copyLog() {
    const csv = ['time,metric,ms,context_mode'].concat(S.latAll.map((x) => [x.at, x.metric, x.ms, x.mode].join(','))).join('\n');
    copyText(csv, `Copied ${S.latAll.length} latency rows. Paste into a spreadsheet.`);
  }

  function exportSession() {
    const transcript = [];
    S.finals.forEach((t) => (t.blocks || []).forEach((b, i) => transcript.push({
      id: t.key + '#' + i,
      src: t.src,
      letter: b.speaker || null,
      speaker: speakerName(t.src, b.speaker),
      text: b.text,
      audioStartMs: b.start,
      audioEndMs: b.end,
      t: S.callStart ? blockWall(t, b) - S.callStart : null,
    })));
    const partials = [];
    S.finals.forEach((t) => t.partials.forEach((p) => partials.push({ turn: t.key, interim: p, final: t.text })));
    return {
      version: 2,
      exportedAt: new Date().toISOString(),
      meta: {
        callType: S.type && S.type.id,
        purpose: S.purpose ? S.purpose.id : null,
        skills: S.activeSkills,
        contextMode: S.contextMode,
        questionModel: S.qQuality,
        modelOverride: MODEL_OVERRIDE || null,
        models: S.models,
        testFile: S.testFile || null,
        audioOffsetMs: S.audioOffsetMs || 0,
        durationMs: S.callStart ? (S.endedAt || Date.now()) - S.callStart : 0,
        docs: S.docs.map((d) => ({ name: d.name, tag: d.tag })),
        glossaryTerms: S.glossary.length,
      },
      transcript,
      partials,
      questionsShown: S.q.shown,
      lateCards: S.lateCards || 0,
      topQuestionChanges: S.q.changes,
      questionsCurrent: S.q.current.map((x) => ({ q: x.q, why: x.why, quote: x.quote, score: x.score, pinned: Boolean(x.pinned) })),
      notInDocs: S.answers.list.filter((a) => a.gap).reverse().map((a) => ({ question: a.question, say: a.answer, followUp: a.followUp, at: a.at, ms: a.ms, dismissed: Boolean(a.dismissed) })),
      docAnswers: S.answers.list.filter((a) => !a.gap).reverse().map((a) => ({ question: a.question, answer: a.answer, source: a.source, support: a.support, at: a.at, ms: a.ms, dismissed: Boolean(a.dismissed), sourceLine: a.ref && a.ref.id })),
      cards: S.cards.slice().reverse().map((c) => ({ term: c.term, full: c.full || '', short: c.short || '', what: c.what, here: c.here, tag: c.tag, at: c.at, sourceLine: c.ref && c.ref.id })),
      guide: S.checklist,
      notes: S.notes,
      summary: S.summary,
      signals: S.signals,
      recap: recapText(),
      recapEdited: Array.from(S.recapEdited),
      feedback: S.q.feedback,
      talk: S.talk,
      latency: { run: S.latRun, all: S.latAll },
      stats: S.stats,
    };
  }

  function downloadExport() {
    const data = JSON.stringify(exportSession(), null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = `signal-session-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function setDebug(on) {
    S.debug = on;
    els.debugToggle.checked = on;
    els.debugBar.hidden = !on;
    store('debug', on);
    renderLatency();
  }

  // ---------- Documents (kept per call type, in this browser) ----------
  // Two kinds: your company's (product, FAQs, pricing: kept for every call, and the only source for answers)
  // and this call's (the account: cleared when the call ends, saved with it in Past calls).
  function docsKey() { return 'docs.' + (S.type ? S.type.id : 'sales'); }
  function thisCallKey() { return 'thiscall.' + (S.type ? S.type.id : 'sales'); }
  const isOurs = (d) => tagInfo(d.tag).side === 'ours';
  const companyDocs = () => S.docs.filter(isOurs);
  const callDocs = () => S.docs.filter((d) => !isOurs(d));
  const tagFor = (side) => sideTag(side).id || (side === 'ours' ? 'team' : 'account');
  const clipDocs = (list) => list.map((d) => Object.assign({}, d, { text: d.text.slice(0, 20000) }));

  function saveDocs() {
    const payload = { docs: companyDocs(), briefs: S.briefs, glossary: S.glossary, checklist: baseChecklist() };
    if (!store(docsKey(), payload)) store(docsKey(), Object.assign({}, payload, { docs: clipDocs(payload.docs) }));
    const call = { with: S.callWith, docs: callDocs(), followUps: S.followUps };
    if (!store(thisCallKey(), call)) store(thisCallKey(), Object.assign({}, call, { docs: clipDocs(call.docs) }));
  }

  function loadDocs() {
    let d = load(docsKey(), null);
    if (!d && S.type && S.type.id === 'sales') {
      const old = load('docs', null);
      if (old) d = Object.assign({}, old, { briefs: { other: (old.briefs || {}).account || '', ours: (old.briefs || {}).team || '' } });
    }
    d = d || {};
    const call = load(thisCallKey(), {}) || {};
    // Older versions kept every document together: account docs found there become this call's.
    const all = (d.docs || []).concat(call.docs || []);
    S.docs = all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i);
    S.callWith = call.with || '';
    S.followUps = call.followUps || [];
    els.callWith.value = S.callWith;
    S.briefs = d.briefs || { other: '', ours: '' };
    S.glossary = d.glossary || [];
    setChecklist(d.checklist || [], S.followUps);
    S.chunks = null;
    S.shown = startShown();
    buildMatchers();
  }

  // The call is over: its documents and "who it's with" were saved with it, so clear them for the next call.
  function clearThisCall() {
    const had = callDocs().length || S.callWith || S.followUps.length;
    S.docs = companyDocs();
    S.callWith = '';
    S.followUps = [];
    S.briefs = Object.assign({}, S.briefs, { other: '' });
    S.chunks = null;
    els.callWith.value = '';
    saveDocs(); // the checklist on screen keeps this call's marks; the saved one drops its last-call lines
    renderDocs();
    if (had) {
      els.prepareMsg.textContent = "This call's documents are saved with it in Past calls and cleared for the next call.";
      els.prepareMsg.dataset.state = '';
    }
  }

  // Past calls with the same account, newest first: matched on the "Who's this call with?" name.
  const withKey = (x) => String(x || '').toLowerCase().replace(/\b(inc|corp|corporation|llc|ltd|co)\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  function pastWith(name) {
    const k = withKey(name);
    if (k.length < 2) return [];
    // A call still running isn't past yet; once it ends it counts, so Prepare for the next call finds it straight away.
    const live = S.running ? S.callId : null;
    return callIndex().filter((c) => c.id !== live && withKey(c.with) === k).slice(0, 3);
  }
  // Their recaps as plain text, for Prepare.
  function pastNotes(list) {
    return list.map((c) => {
      const rec = load(callKey(c.id), null);
      if (!rec) return '';
      const r = rec.recapDoc || {};
      const out = ['Call on ' + callWhen(rec) + (r.title ? ': ' + r.title : '')];
      if (r.summary) out.push('Summary: ' + r.summary);
      Object.keys(r.sections || {}).forEach((k) => { if ((r.sections[k] || []).length) out.push(k + ': ' + r.sections[k].join('; ')); });
      if ((r.open || []).length) out.push('Open questions: ' + r.open.join('; '));
      return out.join('\n');
    }).filter(Boolean).join('\n\n');
  }

  function renderPastHint() {
    const past = pastWith(S.callWith);
    els.pastHint.hidden = !past.length;
    if (!past.length) return;
    const n = past.length;
    els.pastHint.textContent = `${n} past call${n === 1 ? '' : 's'} with ${S.callWith.trim()}. Prepare reads ${n === 1 ? 'its' : 'their'} recap so you pick up where you left off.`;
  }

  function docRow(d) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="name"></span><button class="btn small" type="button">Remove</button>';
    li.querySelector('.name').textContent = d.name;
    li.querySelector('button').onclick = () => {
      S.docs = S.docs.filter((x) => x.id !== d.id);
      S.chunks = null;
      saveDocs();
      renderDocs();
      els.prepareMsg.textContent = 'Documents changed. Click Prepare for the call to update.';
      els.prepareMsg.dataset.state = '';
    };
    return li;
  }

  function renderDocs() {
    els.docCount.textContent = callDocs().length;
    els.contextCount.textContent = companyDocs().length;
    els.noContext.hidden = companyDocs().length > 0;
    [[els.oursList, companyDocs()], [els.thisList, callDocs()]].forEach(([ul, list]) => {
      ul.innerHTML = '';
      list.forEach((d) => ul.appendChild(docRow(d)));
      if (!list.length) ul.innerHTML = '<li class="empty-small">No files yet.</li>';
    });
    renderPastHint();
    els.otherBrief.textContent = S.briefs.other || 'Not prepared yet.';
    els.ourBrief.textContent = S.briefs.ours || 'Not prepared yet.';
    els.termCount.textContent = S.glossary.length;
    els.termList.textContent = S.glossary.map((g) => `${g.term}: ${g.explanation}`).join('\n') || 'Not prepared yet.';
  }

  async function pdfText(file) {
    if (!window.pdfjsLib) throw new Error('The PDF reader did not load. Check your connection and try again.');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(pdf.numPages, 80); i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map((it) => it.str).join(' '));
    }
    return pages.join('\n\n');
  }

  async function addFiles(files, side) {
    const tag = tagFor(side);
    for (const file of files) {
      els.prepareMsg.textContent = 'Reading ' + file.name + '…';
      try {
        const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
        const text = isPdf ? await pdfText(file) : await file.text();
        if (!text.trim()) throw new Error('no readable text (scanned PDFs are not supported)');
        S.docs.push({ id: Date.now() + Math.random(), name: file.name, tag, text: text.slice(0, 60000) });
      } catch (e) {
        els.prepareMsg.textContent = `Could not read ${file.name}: ${e.message}`;
        renderDocs();
        return;
      }
    }
    S.chunks = null;
    saveDocs();
    renderDocs();
    els.prepareMsg.textContent = 'Added. Click Prepare for the call to build the briefs and term map.';
  }

  // Prepare in two passes. The fast model has everything ready in seconds. The smart model then runs in the
  // background and, if it finishes in time, adds the terms the fast one missed (so more cards show instantly).
  // prepareMsg's data-state: busy, upgrading, done or failed (the eval runner waits for done).
  async function prepare() {
    const pastCalls = pastNotes(pastWith(S.callWith));
    if (!S.docs.length && !pastCalls) { els.prepareMsg.textContent = 'Add at least one document first.'; return; }
    const seq = (S.prepSeq = (S.prepSeq || 0) + 1);
    const docsSig = docsSignature();
    const current = () => seq === S.prepSeq && docsSig === docsSignature();
    const body = {
      meetingType: S.meetingType,
      otherLabel: otherLabel(),
      docTags: S.type.docTags || [],
      skill: S.skill,
      model: MODEL_OVERRIDE,
      docs: S.docs.map((x) => ({ name: x.name, tag: x.tag, text: x.text })),
      callWith: S.callWith.trim(),
      pastCalls,
      about: S.about,
    };
    const ready = (secs) => {
      const n = S.checklist.length;
      const g = S.glossary.length;
      return `Ready: ${g} term${g === 1 ? '' : 's'} and ${n} question${n === 1 ? '' : 's'} to ask` + (secs != null ? ` (${fmt(secs)})` : '') + '.';
    };
    const setMsg = (text, state) => { els.prepareMsg.textContent = text; els.prepareMsg.dataset.state = state; };
    els.prepareBtn.disabled = true;
    els.prepareBtn.textContent = 'Preparing…';
    setMsg('This takes about 10 seconds.', 'busy');
    const t0 = now();
    try {
      const d = await api('prepare', { ...body, quality: 'fast' });
      if (!current()) return;
      applyPrepared(d, false);
      setMsg(ready(Math.round(now() - t0)) + ' Adding more terms in the background.', 'upgrading');
    } catch (e) {
      if (current()) setMsg('Prepare failed: ' + e.message, 'failed');
      return;
    } finally {
      els.prepareBtn.disabled = false;
      els.prepareBtn.textContent = 'Prepare for the call';
    }
    try {
      const d = await api('prepare', { ...body, quality: 'smart' });
      if (!current()) return;
      if (!d.timedOut && (d.glossary || []).length) applyPrepared(d, true);
    } catch (e) {
      console.warn('prepare (smart)', e);
    }
    if (current()) setMsg(ready(), 'done');
  }

  // upgrade: merge the smart pass into the fast one. Its terms come first and the fast pass fills gaps.
  // Mid-call, briefs and questions to ask stay as they are so nothing the rep is using changes under them.
  function applyPrepared(d, upgrade) {
    const glossary = d.glossary || [];
    if (upgrade) {
      const have = new Set(glossary.map((g) => norm(g.term)));
      S.glossary = glossary.concat(S.glossary.filter((g) => !have.has(norm(g.term)))).slice(0, 80);
    } else S.glossary = glossary;
    if (!upgrade || !S.running) {
      S.briefs = { other: d.otherBrief, ours: d.ourBrief };
      if (!upgrade || (d.followUps || []).length) S.followUps = d.followUps || [];
      const asked = new Set(S.checklist.filter((x) => x.asked).map((x) => norm(x.q)));
      setChecklist(d.checklist || [], S.followUps, asked);
    }
    buildMatchers();
    saveDocs();
    renderDocs();
    renderGuide();
  }
  // What Prepare was built from: if the documents, their tags or the skills change while a pass is running, its result is dropped.
  const docsSignature = () => S.docs.map((x) => x.name + ':' + x.tag + ':' + x.text.length).join('|') + '#' + withKey(S.callWith) + '#' + (S.type ? S.type.id : '') + '#' + S.skill.length + ':' + S.skill.slice(0, 200);


  // ---------- Past calls ----------
  // Every call saves itself in this browser as it goes: transcript, Recap with the rep's edits, and the feed.
  // A refresh, a crash or a forgotten copy loses nothing. Nothing is sent anywhere new. The newest calls are kept.
  const callKey = (id) => 'call.' + id;
  const callIndex = () => load('calls', []);
  const plain = (x) => JSON.parse(JSON.stringify(x == null ? null : x, (k, v) => (typeof Node !== 'undefined' && v instanceof Node ? undefined : v)));

  function snapshot() {
    const turns = S.finals.map((t) => { blockWall(t); return { key: t.key, src: t.src, text: t.text, blocks: t.blocks, wall: t.wall, firstWall: t.firstWall, startWall: t.startWall || 0 }; });
    const startedAt = S.callStart || (turns[0] && turns[0].firstWall) || Date.now();
    const lastAt = turns.length ? turns[turns.length - 1].wall || turns[turns.length - 1].firstWall : startedAt;
    return {
      v: 1, id: S.callId, startedAt, endedAt: S.endedAt || 0, lastAt,
      typeId: S.type ? S.type.id : '', meetingType: S.meetingType, file: S.mode === 'test' ? S.testFile || '' : '',
      with: (S.callCtx && S.callCtx.with) || '', purpose: (S.callCtx && S.callCtx.purpose) || '', callDocs: (S.callCtx && S.callCtx.docs) || [],
      speakers: plain(S.speakers), turns: plain(turns), signals: plain(S.signals), talk: plain(S.talk),
      recapDoc: plain(S.recapDoc), recapEdited: Array.from(S.recapEdited),
      cards: plain(S.cards), answers: plain(S.answers.list), asked: plain(S.answers.asked),
    };
  }

  function saveCall() {
    clearTimeout(S.saveTimer);
    S.saveTimer = null;
    if (EVAL || !S.finals.length) return;
    if (!S.callId) S.callId = 'c' + Date.now().toString(36);
    const rec = snapshot();
    const meta = { id: rec.id, title: rec.recapDoc.title || '', with: rec.with, purpose: rec.purpose, startedAt: rec.startedAt, endedAt: rec.endedAt, lastAt: rec.lastAt, meetingType: rec.meetingType, file: rec.file };
    const idx = [meta].concat(callIndex().filter((c) => c.id !== rec.id)).sort((a, b) => b.startedAt - a.startedAt);
    while (idx.length > CONFIG.keepCalls) dropStored(idx.pop().id);
    // Browser storage full: drop the oldest call and try again
    while (!store(callKey(rec.id), rec)) {
      const oldest = idx.length > 1 && idx[idx.length - 1].id !== rec.id ? idx.pop() : null;
      if (!oldest) { warn('This browser is out of space, so this call could not be saved. Copy your notes before closing.'); return; }
      dropStored(oldest.id);
    }
    store('calls', idx);
  }
  function scheduleSave() { clearTimeout(S.saveTimer); S.saveTimer = setTimeout(saveCall, 2000); }
  function dropStored(id) { try { localStorage.removeItem('signal.' + callKey(id)); } catch {} }

  function deleteCall(id) {
    dropStored(id);
    store('calls', callIndex().filter((c) => c.id !== id));
    if (S.callId === id && !S.running) { clearTimeout(S.saveTimer); S.saveTimer = null; closeCall(); }
    renderCalls();
  }

  function callWhen(c) {
    const d = new Date(c.startedAt);
    const day = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const mins = Math.max(1, Math.round(((c.endedAt || c.lastAt || c.startedAt) - c.startedAt) / 60000));
    return `${day}, ${time} · ${mins} min`;
  }
  const callTitle = (c) => c.title || (/\b(call|interview)\b/i.test(c.meetingType) ? c.meetingType : c.meetingType + ' call');

  function renderCalls() {
    const list = callIndex();
    els.callList.innerHTML = '';
    if (!list.length) {
      els.callList.innerHTML = '<li class="empty-small">No saved calls yet. Your next call saves itself as it happens.</li>';
      return;
    }
    list.forEach((c) => {
      const li = document.createElement('li');
      li.className = 'call' + (c.id === S.callId ? ' current' : '');
      li.innerHTML = '<button type="button" class="call-open"><span class="call-title"></span><span class="call-meta"></span></button><button type="button" class="link call-del">Delete</button>';
      li.querySelector('.call-title').textContent = callTitle(c);
      li.querySelector('.call-meta').textContent = callWhen(c) + (c.purpose ? ' · ' + c.purpose : '') + (c.file ? ' · Audio file' : '') + (c.id === S.callId ? ' · On screen' : '') + (!c.endedAt ? ' · Ended early' : '');
      li.querySelector('.call-open').onclick = () => openCall(c.id);
      const del = li.querySelector('.call-del');
      del.onclick = () => {
        if (del.dataset.armed) { deleteCall(c.id); return; }
        del.dataset.armed = '1';
        del.textContent = 'Delete for good?';
        del.classList.add('armed');
        setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = 'Delete'; del.classList.remove('armed'); } }, 4000);
      };
      els.callList.appendChild(li);
    });
  }

  async function openCall(id) {
    if (S.running) return;
    const rec = load(callKey(id), null);
    if (!rec) { warn('That call is no longer saved in this browser.'); deleteCall(id); return; }
    if (rec.typeId && S.type && rec.typeId !== S.type.id && S.types.some((t) => t.id === rec.typeId)) await applyType(rec.typeId);
    resetSession();
    S.callId = rec.id;
    S.callCtx = { with: rec.with || '', purpose: rec.purpose || '', docs: rec.callDocs || [] };
    S.callStart = rec.startedAt;
    S.endedAt = rec.endedAt || rec.lastAt || rec.startedAt;
    S.mode = rec.file ? 'test' : 'live';
    S.testFile = rec.file;
    S.speakers = rec.speakers || {};
    S.signals = rec.signals || [];
    S.youHint = { shown: true, closed: true };
    (rec.turns || []).forEach((x) => {
      const t = { ...x, final: true, partial: '', speaker: null, el: null, words: [], partials: [] };
      S.turns.set(t.key, t);
      S.finals.push(t);
    });
    S.sourcesUsed = Array.from(new Set(S.finals.map((t) => t.src)));
    S.notesIndex = S.finals.length;
    S.cards = rec.cards || [];
    S.answers.list = rec.answers || [];
    S.answers.asked = rec.asked || [];
    S.recapDoc = Object.assign({ summary: '', sections: {}, open: [] }, rec.recapDoc);
    S.recapEdited = new Set(rec.recapEdited || []);
    S.talk = rec.talk || { you: 0, other: 0 };
    S.finals.forEach(renderTurn);
    els.transcript.scrollTop = 0;
    renderTalk();
    renderFeed();
    renderNext();
    renderRecap();
    showEnded();
    els.pastTitle.textContent = callTitle({ ...rec, title: S.recapDoc.title });
    els.pastWhen.textContent = callWhen(rec);
    els.pastBar.hidden = false;
    els.callsMenu.open = false;
    // The call ended before its recap was written (a refresh or a crash): write it now.
    if (!S.recapDoc.done && S.finals.length >= 2) finishCall();
  }

  function closeCall() {
    resetSession();
    els.app.classList.remove('ended');
    els.nextDetails.open = true;
    els.feedDetails.open = true;
    els.recapDetails.open = false;
    renderTalk();
  }

  // ---------- Wire up ----------
  els.youHintClose.addEventListener('click', hideYouHint);
  els.lockForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.lockMsg.textContent = '';
    try { await unlock(els.passcode.value.trim()); } catch (err) { els.lockMsg.textContent = err.message; }
  });
  els.logoutBtn.onclick = () => lockApp('');
  els.startBtn.onclick = startLive;
  els.testFile.onchange = () => { const f = els.testFile.files[0]; els.testFile.value = ''; if (f) startTest(f); };
  els.stopBtn.onclick = () => stopAll();
  els.askBtn.onclick = (e) => {
    e.preventDefault();
    if (!S.finals.length && !liveTail().length) { info('Nothing to work from yet. Start a call or test first.'); return; }
    runQuestions(now(), true);
  };
  // Two side panels, one open at a time: Your context (every call) and Call setup (this call).
  // Panels open below the top bar, so its buttons stay where they are and usable (switch panels in one click).
  const placePanels = () => document.documentElement.style.setProperty('--panel-top', document.querySelector('.topbar').getBoundingClientRect().bottom + 'px');
  addEventListener('resize', placePanels);
  function openPanel(panel) {
    closeMenus();
    placePanels();
    els.contextDrawer.hidden = panel !== els.contextDrawer;
    els.drawer.hidden = panel !== els.drawer;
    renderDocs();
  }
  function closePanels() { els.drawer.hidden = true; els.contextDrawer.hidden = true; }
  els.contextBtn.onclick = () => openPanel(els.contextDrawer);
  els.docsBtn.onclick = () => openPanel(els.drawer);
  els.openContext.onclick = () => openPanel(els.contextDrawer);
  els.closeDrawer.onclick = closePanels;
  els.closeContext.onclick = closePanels;
  els.aboutYou.addEventListener('input', () => { S.about = els.aboutYou.value; store('about', S.about); });
  // Header menus (Past calls, Settings) drop down under their button. One open at a time;
  // a click elsewhere or Escape closes them. Past calls waits until the call ends.
  const menus = () => Array.from(document.querySelectorAll('.topbar details.menu'));
  const closeMenus = (except) => menus().forEach((m) => { if (m !== except) m.open = false; });
  els.callsBtn.addEventListener('click', (e) => { if (S.running) e.preventDefault(); });
  menus().forEach((m) => m.addEventListener('toggle', () => {
    if (!m.open) return;
    closeMenus(m);
    closePanels();
    if (m === els.callsMenu) renderCalls();
  }));
  document.addEventListener('click', (e) => { const path = e.composedPath(); menus().forEach((m) => { if (m.open && !path.includes(m)) m.open = false; }); });
  els.pastClose.onclick = closeCall;
  addEventListener('pagehide', () => { if (S.saveTimer || S.running) saveCall(); });
  [['oursFiles', 'ours'], ['thisFiles', 'other']].forEach(([id, side]) => {
    els[id].onchange = () => { const f = Array.from(els[id].files); els[id].value = ''; if (f.length) addFiles(f, side); };
  });
  els.callWith.addEventListener('input', () => { S.callWith = els.callWith.value; renderPastHint(); });
  els.callWith.addEventListener('change', () => {
    S.callWith = els.callWith.value.trim();
    els.callWith.value = S.callWith;
    saveDocs();
    if (els.prepareMsg.dataset.state === 'done') { els.prepareMsg.textContent = 'Changed who the call is with. Click Prepare for the call to update.'; els.prepareMsg.dataset.state = ''; }
  });
  els.prepareBtn.onclick = prepare;
  els.meetingType.onchange = () => { if (!S.running) applyType(els.meetingType.value); };
  els.copyLog.onclick = copyLog;
  els.exportBtn.onclick = downloadExport;
  els.copyRecap.onclick = () => { S.recap = recapText(); copyText(S.recap, 'Recap copied. Paste it into your CRM or notes.'); };
  els.debugToggle.onchange = () => setDebug(els.debugToggle.checked);
  els.transcript.addEventListener('scroll', updateJump, { passive: true });
  els.jumpLive.onclick = () => { els.transcript.scrollTop = els.transcript.scrollHeight; updateJump(); };
  els.contextMode.onchange = () => { S.contextMode = els.contextMode.value; store('contextMode', S.contextMode); renderLatency(); };
  els.qGap.onchange = () => { const v = Math.max(2, Math.min(60, Number(els.qGap.value) || 8)); els.qGap.value = v; S.qGapMs = v * 1000; store('qGap', v); };
  els.qModel.onchange = () => { S.qQuality = els.qModel.value; store('qModel', S.qQuality); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePanels(); closeMenus(); } });

  // Start-up
  S.about = load('about', '');
  els.aboutYou.value = S.about;
  S.contextMode = load('contextMode', 'hybrid');
  els.contextMode.value = S.contextMode;
  S.qQuality = load('qModel', 'fast');
  els.qModel.value = S.qQuality;
  const gap = load('qGap', 8);
  els.qGap.value = gap;
  S.qGapMs = gap * 1000;
  S.known = load('known', []);
  setDebug(load('debug', false) || EVAL);
  loadTypes();
  const saved = load('passcode', '');
  if (saved) unlock(saved).catch(() => lockApp(''));

  // Hooks for the eval runner and quick checks in the browser console.
  window.__signal = { S, CONFIG, renderNext, renderFeed, onTurn, exportSession, applyType, renderGuide, runQuestions, trace, saveCall, openCall, setRunningUi, resetSession, seedFollowUp };
})();
