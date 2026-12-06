// Browser test against the mock backend. Run: npm run test:ui (needs Playwright's Chromium).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
process.env.MOCK_FAIL_FIRST = '2';
const { start, calls } = await import('./mock-server.mjs');
const { chromium } = createRequire(import.meta.url)('playwright');

test('live session flow: interim text, speakers, retries, questions, tracing, guide, notes, recap', async () => {
  const server = await start(4399);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto('http://localhost:4399/');
    await page.fill('#passcode', 'test123');
    await page.click('#lockForm button');
    await page.waitForSelector('#app:not([hidden])');
    await page.waitForTimeout(300);
    assert.equal(await page.$eval('#debugBar', (e) => e.hidden), true, 'debug info is hidden by default');

    assert.equal(await page.$eval('#meetingType option:checked', (e) => e.textContent), 'Sales call');
    // Your context: what you sell and about you, used on every call
    await page.click('#docsBtn');
    assert.equal(await page.$eval('#noContext', (e) => e.hidden), false, 'Call setup points to Your context when it is empty');
    await page.click('#openContext');
    assert.equal(await page.$eval('#drawer', (e) => e.hidden), true, 'one panel at a time');
    assert.equal(await page.$eval('#contextDrawer', (e) => e.hidden), false);
    assert.equal(await page.$eval('#oursTitle', (e) => e.textContent), 'Your product and company');
    await page.setInputFiles('#oursFiles', { name: 'one-pager.txt', mimeType: 'text/plain', buffer: Buffer.from('Fictional product one-pager about HBM.') });
    await page.fill('#aboutYou', 'New AE. Goal this quarter: 3 pilots.');
    assert.equal(await page.$eval('#contextCount', (e) => e.textContent), '1');
    // Call setup: only this call. What it's for picks the skills; who it's with; what you know about them
    await page.click('#docsBtn');
    assert.equal(await page.$eval('#contextDrawer', (e) => e.hidden), true);
    assert.equal(await page.$eval('#noContext', (e) => e.hidden), true);
    assert.deepEqual(await page.$$eval('#purposeList .skill-name', (els) => els.map((e) => e.textContent)), ['Discovery', 'Qualification']);
    assert.equal(await page.$eval('input[name="purpose"]:checked', (e) => e.value), 'discovery', 'Discovery by default');
    await page.check('input[name="purpose"][value="qualification"]');
    assert.equal(await page.$eval('#thisTitle', (e) => e.textContent), 'What you know about them');
    await page.setInputFiles('#thisFiles', { name: 'acme-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Acme runs AI clusters in three regions.') });
    await page.fill('#callWith', 'Acme');
    await page.press('#callWith', 'Tab');
    assert.deepEqual(await page.$$eval('#oursList .name', (els) => els.map((e) => e.textContent)), ['one-pager.txt']);
    assert.deepEqual(await page.$$eval('#thisList .name', (els) => els.map((e) => e.textContent)), ['acme-notes.txt']);
    assert.equal(await page.$eval('#pastHint', (e) => e.hidden), true, 'no past calls with Acme yet');
    await page.click('#prepareBtn');
    await page.waitForFunction(() => /Ready/.test(document.getElementById('prepareMsg').textContent));
    // Prepare: the fast pass first, then the smart pass adds terms in the background
    await page.waitForFunction(() => document.getElementById('prepareMsg').dataset.state === 'done');
    assert.deepEqual(calls.filter((c) => c.path === '/api/prepare').map((c) => c.quality), ['fast', 'smart']);
    assert.equal(calls.find((c) => c.path === '/api/prepare').callWith, 'Acme', 'Prepare knows who the call is with');
    assert.deepEqual(calls.find((c) => c.path === '/api/prepare').docTags, ['team', 'account']);
    const firstPrep = calls.find((c) => c.path === '/api/prepare');
    assert.match(firstPrep.skill, /MEDDICC/, 'Qualification adds MEDDICC');
    assert.equal(firstPrep.meetingType, 'Sales call (qualification)');
    assert.equal(firstPrep.about, 'New AE. Goal this quarter: 3 pilots.', 'About you goes to Prepare');
    assert.deepEqual(await page.evaluate(() => window.__signal.S.glossary.map((g) => g.term)), ['KV cache', 'HBM'], 'smart terms merged in');
    assert.match(await page.$eval('#prepareMsg', (e) => e.textContent), /^Ready: 2 terms and 2 questions to ask\.$/);
    await page.click('#closeDrawer');

    const headerButtons = () => page.$$eval('.topbar .controls > .btn, .topbar .controls > label.btn, .topbar .menu > summary', (els) => els.filter((e) => e.offsetParent).map((e) => e.textContent.trim().replace(/\s+\d+$/, '')));
    const before = await headerButtons();
    await page.evaluate(() => {
      const s = window.__signal;
      s.S.running = true; s.S.mode = 'test';
      s.S.sources.file = { startWall: Date.now() - 20000 }; s.S.callStart = Date.now() - 20000;
      s.setRunningUi(true);
      const words = (text, sp, t0) => text.split(' ').map((x, i) => ({ text: x, speaker: sp, start: t0 + i * 300, end: t0 + i * 300 + 250, word_is_final: true }));
      // Interim with unstable word list: displayed text must come from the transcript string
      s.onTurn('file', { turn_order: 1, transcript: 'We run about 12,000 H100s', end_of_turn: false, words: [{ text: 'We', start: 0, end: 200 }, { text: "n't", start: 300, end: 500 }] });
    });
    assert.equal(await page.$eval('.turn-group.interim .text', (e) => e.textContent), 'We run about 12,000 H100s');
    // A model name mid-sentence asks for a card right away, without waiting for 18 words or the end of the turn
    for (let i = 0; i < 20 && !calls.some((c) => c.mode === 'concepts'); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(calls.some((c) => c.mode === 'concepts' && /H100s/.test(c.latest || '')), 'jargon in a partial sends a card request at once');
    // During a call the header keeps the same buttons in the same places; Stop and Live sit in the Transcript header
    assert.deepEqual(await headerButtons(), before, 'header does not change during a call');
    assert.equal(await page.$eval('#startBtn', (e) => e.disabled), true, 'Start greys out instead of disappearing');
    assert.equal(await page.$eval('#callsBtn', (e) => e.getAttribute('aria-disabled')), 'true', 'Past calls greys out during the call');
    await page.click('#callsBtn');
    assert.equal(await page.$eval('#callsMenu', (e) => e.open), false, 'and does not open');
    assert.ok(await page.$('.transcript-pane .call-head #stopBtn:not([hidden])'), 'Stop is next to the Transcript title');
    assert.match(await page.$eval('#liveTag', (e) => e.textContent), /^Live 0:2\d$/, 'Live shows elapsed time');
    assert.ok(await page.$('.ask-block #askBtn:not([hidden])'), 'Ask now is in Next move');

    await page.evaluate(() => {
      const s = window.__signal;
      const words = (text, sp, t0) => text.split(' ').map((x, i) => ({ text: x, speaker: sp, start: t0 + i * 300, end: t0 + i * 300 + 250 }));
      const a = 'Can you tell me how your fleet is set up today?';
      const b = 'Sure. We run about 12,000 H100s and memory bandwidth is the bottleneck. We are evaluating CXL memory pooling next year.';
      s.onTurn('file', { turn_order: 1, transcript: a + ' ' + b, end_of_turn: true, words: [...words(a, 'A', 0), ...words(b, 'B', 3600)] });
    });
    const labels = await page.$$eval('.turn .who', (els) => els.map((e) => e.textContent));
    assert.deepEqual(labels.slice(0, 2), ['Speaker 1', 'Speaker 2']);
    assert.equal(await page.$eval('#youHint', (e) => e.hidden), false, 'reminder to mark yourself is shown');
    await page.click('.turn .who >> nth=0');
    assert.equal(await page.$eval('#youHint', (e) => e.hidden), true, 'reminder goes away once You is marked');
    assert.equal(await page.$eval('.turn .who', (e) => e.textContent), 'You');

    // Questions arrive despite two forced 429s
    await page.waitForFunction(() => document.querySelectorAll('.ask-block .q').length === 3 && !document.getElementById('questions').classList.contains('streaming') && !document.getElementById('qState').textContent, null, { timeout: 15000 });
    const retried = await page.evaluate(() => window.__signal.S.stats.retries);
    assert.ok(retried >= 2, 'retried after 429');
    assert.ok(await page.evaluate(() => window.__signal.S.stats.fallbacks > 0), 'backup model counted');
    assert.notEqual(await page.$eval('#status', (e) => e.textContent), 'Using backup model', 'backup model notice stays in debug info');
    // Next move: the best question pinned with an Ask tag; the other two listed under "Or ask"
    assert.equal(await page.$eval('#nextMove .pill', (e) => e.textContent), 'Ask');
    assert.equal(await page.$$eval('#questions .q', (els) => els.length), 2);
    assert.equal(await page.$eval('#altLabel', (e) => e.textContent), 'Or ask');
    assert.ok(await page.$('#nextMove .q.is-new'), 'new question has a New dot');

    // Trace a question back to the transcript
    await page.click('#nextMove .qtext');
    assert.match(await page.$eval('mark', (e) => e.textContent), /evaluating CXL memory pooling/i);

    // Concept card from the call, tagged by source
    await page.waitForSelector('#feed .item.concept');
    const tags = await page.$$eval('#feed .concept .src', (els) => els.map((e) => e.textContent));
    assert.ok(tags.includes('From call') || tags.includes('From docs'));
    // Collapsed concept: term with the acronym spelled out, a bold takeaway, and what it means here
    const cxl = page.locator('#feed .concept', { hasText: 'CXL' });
    assert.equal(await cxl.locator('.term-name').textContent(), 'CXL (Compute Express Link)');
    assert.equal(await cxl.locator('.item-main').textContent(), 'Lets servers share one pool of memory');
    assert.match(await cxl.locator('> .here').textContent(), /^Here: They are evaluating it/);
    assert.equal(await cxl.locator('.item-more').isHidden(), true, 'source and extra detail stay folded');
    // Expanded: the longer text is skipped because it repeats the takeaway; source and I know this appear
    await cxl.locator('.chev').click();
    const open = page.locator('#feed .concept', { hasText: 'CXL' });
    assert.equal(await open.locator('.item-more .exp').count(), 0, 'no repeated explanation');
    assert.equal(await open.locator('.item-more .src').textContent(), 'From call');
    // Ask next sits above the feed
    assert.ok(await page.evaluate(() => document.getElementById('questions').compareDocumentPosition(document.getElementById('feed')) & Node.DOCUMENT_POSITION_FOLLOWING));

    // The prospect asks something the documents cover: an answer card with its source file
    await page.evaluate(() => {
      const s = window.__signal;
      const text = 'Does the product in your one-pager support HBM?';
      s.onTurn('file', { turn_order: 5, transcript: text, end_of_turn: true, words: text.split(' ').map((x, i) => ({ text: x, speaker: 'B', start: 15000 + i * 300, end: 15000 + i * 300 + 250 })) });
    });
    // ...pinned as the next move, above the questions, until You reply
    await page.waitForSelector('#nextMove .item.answer .ans', { timeout: 8000 });
    assert.equal(await page.$eval('#nextMove .answer .pill', (e) => e.textContent), 'Answer');
    assert.match(await page.$eval('#nextMove .answer .src', (e) => e.textContent), /Source: one-pager\.txt/);
    assert.equal(await page.$eval('#altLabel', (e) => e.textContent), 'Then ask');
    assert.equal(await page.$$eval('#questions .q', (els) => els.length), 3, 'all three questions wait underneath');
    assert.equal(await page.$('#feed .answer'), null, 'not repeated in the feed while pinned');
    await page.evaluate(() => {
      const s = window.__signal;
      const text = 'Yes, it is built around HBM, and I can send the spec sheet.';
      s.onTurn('file', { turn_order: 6, transcript: text, end_of_turn: true, words: text.split(' ').map((x, i) => ({ text: x, speaker: 'A', start: 30000 + i * 300, end: 30000 + i * 300 + 250 })) });
    });
    assert.equal(await page.$eval('#nextMove .pill', (e) => e.textContent), 'Ask', 'after You reply, the next question takes the pinned cell');
    assert.ok(await page.$('#feed .item.answer'), 'the answer moves down to the feed');

    // A question from a speaker who turns out to be You: once they're marked as You, its answer disappears
    await page.evaluate(() => {
      const s = window.__signal;
      s.S.reqTimes = []; // fresh request budget for this step
      const text = 'What does HBM cost per rack in the product one-pager?';
      s.onTurn('file', { turn_order: 7, transcript: text, end_of_turn: true, words: text.split(' ').map((x, i) => ({ text: x, speaker: 'C', start: 40000 + i * 300, end: 40000 + i * 300 + 250 })) });
    });
    await page.waitForFunction(() => window.__signal.S.answers.list.some((a) => a.letter === 'C'), null, { timeout: 8000 });
    await page.locator('.turn', { hasText: 'cost per rack' }).locator('.who').click();
    assert.equal(await page.evaluate(() => window.__signal.S.answers.list.some((a) => a.letter === 'C')), false, 'answer to your own question removed');
    await page.click('.turn .who >> nth=0'); // mark the original rep as You again
    assert.ok(calls.some((c) => c.mode === 'answer'), 'answer request sent');

    // A question for You that the documents don't cover: "Not in docs" with a line to hold the point
    await page.evaluate(() => {
      const s = window.__signal;
      s.S.reqTimes = [];
      const text = 'Does it support AMD servers too?';
      s.onTurn('file', { turn_order: 8, transcript: text, end_of_turn: true, words: text.split(' ').map((x, i) => ({ text: x, speaker: 'B', start: 45000 + i * 300, end: 45000 + i * 300 + 250 })) });
    });
    await page.waitForSelector('#nextMove .item.answer.gap', { timeout: 8000 });
    assert.equal(await page.$eval('#nextMove .gap .pill', (e) => e.textContent), 'Not in docs');
    assert.match(await page.$eval('#nextMove .gap .ans', (e) => e.textContent), /confirm AMD MI300 support/i);
    assert.equal(await page.$eval('#nextMove .gap .src', (e) => e.textContent), 'In your recap if still open');

    // You ask a guide question and the first suggested question
    await page.evaluate(() => {
      const s = window.__signal;
      s.onTurn('file', { turn_order: 2, transcript: 'How do you measure success today? And what would a pilot need to prove?', end_of_turn: true, words: 'How do you measure success today? And what would a pilot need to prove?'.split(' ').map((x, i) => ({ text: x, speaker: 'A', start: 20000 + i * 300, end: 20000 + i * 300 + 250 })) });
    });
    await page.waitForFunction(() => /1 of 2/.test(document.getElementById('guideCount').textContent), null, { timeout: 8000 });

    // Stop: notes and recap
    await page.evaluate(() => { window.__signal.S.notesAt = 0; });
    await page.click('#stopBtn');
    assert.equal(await page.$eval('#startBtn', (e) => e.disabled), false, 'Start is usable again after the call');
    assert.equal(await page.$eval('#stopBtn', (e) => e.hidden), true);
    // One Recap: summary, notes and open questions; the live feed folds away
    await page.waitForFunction(() => /AMD/.test(document.querySelector('#recapBody [data-key="open"]').textContent), null, { timeout: 10000 });
    assert.equal(await page.$eval('#recapDetails', (e) => e.open), true, 'recap opens after the call');
    assert.equal(await page.$eval('#feedDetails', (e) => e.open), false, 'live feed folds after the call');
    assert.equal(await page.$eval('#nextDetails', (e) => e.open), false, 'Next move folds after the call');
    assert.match(await page.$eval('#recapBody [data-key="summary"]', (e) => e.textContent), /scaling inference/);
    assert.match(await page.$eval('#recapBody [data-key="Pain points"]', (e) => e.textContent), /Memory bandwidth/);
    assert.ok(await page.$('.badge'), 'competitor badge shown in transcript');

    // Edit a line inline; the copy text uses the edit
    await page.click('#recapBody [data-key="Next steps"] li');
    await page.keyboard.press('End');
    await page.keyboard.type(' by Friday');
    assert.match(await page.evaluate(() => window.__signal.exportSession().recap), /- Send pilot proposal by Friday/);

    // Text that arrives after Stop does not start new questions ("thinking…" stays off)
    await page.evaluate(() => {
      const text = 'One last thing, does it support AMD servers as well?';
      window.__signal.onTurn('file', { turn_order: 9, transcript: text, end_of_turn: true, words: text.split(' ').map((x, i) => ({ text: x, speaker: 'B', start: 60000 + i * 300, end: 60000 + i * 300 + 250 })) });
    });
    await page.waitForTimeout(1500);
    assert.equal(await page.$eval('#qState', (e) => e.textContent), '', 'no thinking after the call');

    // Export contains the essentials
    const exp = await page.evaluate(() => window.__signal.exportSession());
    assert.ok(exp.transcript.length >= 3 && exp.questionsShown.length >= 3 && exp.recap);
    assert.equal(exp.docAnswers.length, 1, 'answers are in the export');
    assert.equal(exp.notInDocs.length, 1, 'questions not in the docs are in the export');
    assert.ok(calls.some((c) => c.mode === 'recap' && c.notInDocs.includes('Confirm AMD MI300 support')), 'recap is told what was not in the docs');
    assert.ok(calls.filter((c) => c.mode === 'answer').every((c) => c.excerpts.every((n) => n === 'one-pager.txt')), 'answers use only your company docs');
    // This call's docs and name were saved with the call, then cleared for the next one; company docs stay
    assert.equal(await page.$eval('#callWith', (e) => e.value), '');
    assert.deepEqual(await page.$$eval('#thisList .name', (els) => els.length), 0);
    assert.deepEqual(await page.$$eval('#oursList .name', (els) => els.map((e) => e.textContent)), ['one-pager.txt']);
    assert.match(await page.$eval('#prepareMsg', (e) => e.textContent), /saved with it in Past calls and cleared/);
    const saved = await page.evaluate(() => { const id = window.__signal.S.callId; return JSON.parse(localStorage.getItem('signal.call.' + id)); });
    assert.equal(saved.with, 'Acme');
    assert.deepEqual(saved.callDocs.map((d) => d.name), ['acme-notes.txt']);

    // Past calls: the call saved itself, survives a reload, and reopens with the rep's edits
    await page.evaluate(() => window.__signal.saveCall());
    await page.click('#callsBtn');
    assert.equal(await page.$eval('#callList .call-title', (e) => e.textContent), 'Acme: CXL pooling pilot', 'the recap names the call');
    assert.match(await page.$eval('#callList .call-meta', (e) => e.textContent), /Qualification/, 'what the call was for is saved with it');
    assert.ok(await page.$eval('#callsMenu .calls-panel', (e) => getComputedStyle(e).position === 'absolute'), 'Past calls drops down like Settings');
    await page.click('#transcript'); // a click elsewhere closes it
    assert.equal(await page.$eval('#callsMenu', (e) => e.open), false);
    // The rep renames the call in the Recap; the AI never overwrites it
    assert.equal(await page.$eval('#recapBody [data-key="title"]', (e) => e.textContent), 'Acme: CXL pooling pilot');
    await page.click('#recapBody [data-key="title"]');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Acme intro with Dana');
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval('#recapBody [data-key="title"]', (e) => e.textContent), 'Acme intro with Dana', 'Enter ends the name, no new line');
    await page.click('#callsBtn');
    assert.equal(await page.$eval('#callList .call-title', (e) => e.textContent), 'Acme intro with Dana', 'the new name shows in Past calls');
    await page.reload();
    await page.waitForSelector('#app:not([hidden])');
    await page.click('#callsBtn');
    await page.click('#callList .call-open');
    assert.equal(await page.$eval('#pastBar', (e) => e.hidden), false, 'a bar says which past call is on screen');
    assert.equal(await page.$eval('#pastTitle', (e) => e.textContent), 'Acme intro with Dana');
    assert.ok((await page.$$('.turn')).length >= 5, 'transcript is back');
    assert.equal(await page.$eval('.turn .who', (e) => e.textContent), 'You', 'who was marked as You is kept');
    assert.match(await page.$eval('#recapBody [data-key="Next steps"]', (e) => e.textContent), /by Friday/, 'recap edits are kept');
    assert.match(await page.$eval('#recapBody [data-key="open"]', (e) => e.textContent), /AMD/);
    assert.equal(await page.$eval('#nextDetails', (e) => e.open), false, 'opens in the after-call layout');
    assert.match(await page.evaluate(() => window.__signal.exportSession().recap), /by Friday/, 'Copy as CRM notes uses the saved edits');

    // Next call with Acme: the last call's recap feeds Prepare, and its open item comes first
    await page.click('#pastClose');
    await page.click('#docsBtn');
    await page.fill('#callWith', 'Acme');
    assert.match(await page.$eval('#pastHint', (e) => e.textContent), /^1 past call with Acme\./);
    await page.press('#callWith', 'Tab');
    await page.click('#prepareBtn');
    await page.waitForFunction(() => document.getElementById('prepareMsg').dataset.state === 'done');
    const prep = calls.filter((c) => c.path === '/api/prepare').pop();
    assert.match(prep.pastCalls, /Acme intro with Dana/, 'past recap is sent with its name');
    assert.match(prep.pastCalls, /Open questions: .*AMD/, 'and its open questions');
    assert.match(await page.$eval('#guideList li', (e) => e.textContent), /^Last time you asked about AMD MI300.*Last call$/, 'questions to ask start with the follow-up');
    await page.click('#closeDrawer');
    await page.evaluate(() => { const s = window.__signal; s.resetSession(); s.S.running = true; s.seedFollowUp(); });
    assert.match(await page.$eval('#nextMove', (e) => e.textContent), /Open from your last call with Acme.*Last time you asked about AMD MI300/, 'first Next move closes the loop');
    await page.evaluate(() => { const s = window.__signal; s.S.running = false; s.resetSession(); });
    await page.click('#callsBtn');
    await page.click('#callList .call-open'); // back to the saved call, to remove it below
    // Removing a call asks once more first
    await page.click('#callsBtn');
    await page.click('#callList .call-del');
    assert.equal(await page.$$eval('#callList .call', (els) => els.length), 1, 'first click only asks');
    await page.click('#callList .call-del');
    assert.match(await page.$eval('#callList', (e) => e.textContent), /No saved calls yet/);
    assert.equal(await page.$eval('#pastBar', (e) => e.hidden), true, 'removing the call on screen clears it');

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
