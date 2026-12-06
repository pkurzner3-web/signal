# Changelog

## Dec 6, 2026: past calls found right after a call
- **Fix:** typing the same account into Call setup right after a call ended found no past call until you clicked Close, because the call whose recap was still on screen was skipped as the current call. Now only a call that is still running is skipped. (`app.js` pastWith)
- **Demo fixture** `evals/fixtures/demo-lumora-discovery`: a 1:45 discovery call with Gemini voices for the Loom walkthrough, plus `northwind-notes.txt` for What you know about them. Tested end to end: cards, the vLLM answer with its source, Not in docs for MI300X, the recap, and Prepare again for the same account opening with last call's open items

## Dec 6, 2026: quality over quantity for questions and concept cards
Why: the second rater found that a third of follow-up questions repeated an earlier one, asked what the buyer had just said, or handed the buyer's own question back, and 3 of 10 concept cards explained basics.
- **No repeats or echoes.** A suggested question that matches one already shown, asked or dismissed, or the buyer's own recent question, is dropped before it reaches the screen. This is a check in code, not only a prompt rule. A question re-suggested while it's still on screen keeps its place and pin, and is no longer logged as shown twice (that logging made some earlier "repeats", including some the second rater counted, look worse than what the rep saw). (`logic.js` freshQuestions, `app.js` runQuestions)
- **Backups only when they're strong.** Next move always shows the best question. **Or ask** adds up to two more only if the AI rates them 4 or 5 out of 5, so some turns show one question instead of three. (`CONFIG.backupMinScore`)
- **The questions prompt** drops any question the last 60 seconds already answer and never hands the buyer's question back. (`prompts/questions.txt`)
- **No cards for basics.** Each call type has a `basics` list in `skills/index.json` (latency, inference, GPU, hallucination...). Those terms never get a card, from the docs or the AI. They're filtered in the browser and not sent to the AI: sending the list as "already explained" made the AI skip real terms too. Prepare also leaves single everyday words out of the term map. (`app.js` startShown, `prompts/prepare.txt`)
- **Late cards are dropped.** An AI concept card that would show more than 10 s after the term was said is skipped. (`CONFIG.cardMaxAgeMs`)
- **New eval numbers:** question repeat rate, echo rate, cards for basics, late cards dropped, and items shown per minute. (`evals/metrics.mjs`)
- **Result** (Kira's two scripts, before and after builds alternated so both saw the same Gemini speed): repeats 9% to 0%, basics cards 0.9 per call to 0, items per minute 22 to 17, questions per call 7.5 to 5.5. Card time and term coverage stayed within run-to-run noise. Questions started 0.3 s later in the app, but timed directly with the same request the new prompt was not slower (0.9 s vs 1.6 s median).
- Gemini was 2 to 3 times slower this morning than last night on both builds, so these runs aren't comparable with the Dec 5 and 6 numbers above.

## Dec 6, 2026: faster concept cards for jargon
- **Why card time went up (2.3 s to 3.2 s on Kira's scripts):** not a slower pipeline. The AI step takes the same 0.6 to 1 s in both builds. Two things moved the number. The new build found more of the hard terms (p99 latency, LLM-as-a-judge) that the old one missed, and those arrive late, which raises the median. And AI cards waited for 18 new words or the end of the turn, so a term said early in a long answer sat for 3 to 5 s.
- **Fix: acronyms and model names ask for a card right away.** When the live transcript shows a word like VPC, SOC2, INT8, p99 or vLLM that isn't in your docs' term map, Signal asks for a card with the last 14 words, without waiting (at most every 1.5 s). The words still go out with the regular check, so nothing said around them is skipped. Everyday acronyms (CEO, GPU, ROI, Q3) and numbers with units are ignored. (`logic.js` jargonCandidates, `app.js` onPartial)
- **Result:** card time 2.0 s (4 runs), down from 3.2 s before the fix and 2.3 s on the old build. Acronym cards often land in under 2 s; VPC was about 4 s before.
- The cards prompt now ignores words that look like transcription slips (it made a card for "on1", a half-heard "on one"). (`prompts/concepts.txt`)
- Lowercase names (pinecone, time to first token) still wait for 18 words or the end of the turn.

## Dec 6, 2026: Your context, and Call setup is only about the upcoming call
- **New top-bar button, Your context** (side panel, used on every call): **Your product and company** documents (the only source for answers) and **About you**, a short note on your style and goals that shapes suggested questions and briefs. It's never used to answer the buyer.
- **Call setup is now only this call:** **What's this call for?**, **Who's this call with?**, **What you know about them**, past calls with them, and Prepare. If Your context is empty, Call setup says so, with a link to it.
- **What's this call for?** replaces the skill switches. **Discovery** uses the technical discovery skill; **Qualification** adds MEDDICC on top. Recruiting: behavioral, technical or both. The choice is remembered, sent to the AI with the call type ("Sales call (qualification)") and saved with each call, so Past calls show what each one was for.
- **Call type renamed Sales call** (it was Sales discovery), since discovery is now one kind of sales call.
- Side panels open below the top bar, so the top bar stays visible and you can switch panels in one click. One panel is open at a time.
- Follow-up lines from past calls no longer guess: they only give an answer your documents state directly, and they ask whether a promised step happened instead of claiming it did. (`prompts/prepare.txt`)

## Dec 6, 2026: evals: Kira's scripts automated, buyer-question test, second rater
- **Kira's two Run A scripts are now automated fixtures** (`evals/fixtures/kira-s1-*`, `kira-s2-*`), so any build can be scored on her calls. Ran the old build (e5d224e) and the new one on the same audio and docs; results are in the scorecard's new "automated" group.
- **New eval metrics:** whether each of the script's technical terms got a concept card and how many seconds after the word (timed, replacing estimates), and whether the buyer's last question got the right reply (answer from the docs, or Not in docs).
- **Buyer-question test** (`npm run eval:answers`): 22 things a buyer says, with what Signal should do. Final build: 22 of 22, no made-up answers, 0.7 s median.
- **Bug fix found by that test:** a question with a number in it ("Is CXL 3.0 supported?") was split at the dot and never reached the AI. (`logic.js`)
- **Second rater:** Claude graded every card and question from both automated runs on Kira's scale (`evals/manual/2026-12-06-claude-second-rater.json`). Questions now finish, but a third of them repeat an earlier question or ask what the buyer just said.
- **Run B checklist for Kira** (`evals/manual/RUN-B-CHECKLIST.md`). Two spec checks we changed on purpose (one card on screen, delayed label) are marked NA in the scorecard; Kira's baseline recomputes to 84 without them.

## Dec 6, 2026: company context vs this call's context
- **Call setup has two parts.** **Your company (all calls)** holds what you sell (product, technical FAQs, pricing, discovery checklist) and is kept for every call. **This call** has **Who's this call with?** and the account's documents; when the call ends they're saved with it in Past calls and cleared for the next call. The tag picker is gone: where you add a file says what it is. Documents saved by older versions sort themselves by their old tag.
- **Answers come only from your company's documents**, never from notes about the account.
- **Past calls with the same account feed the next one.** Type the same name in **Who's this call with?** and Signal shows how many past calls it found. Prepare reads their recaps (summary, notes, open questions): the account brief starts with where things stood, and questions to ask start with up to three lines that close the loop (marked **Last call**). The top one is the first Next move when the call starts. (`app.js`, `api/prepare.js`, `prompts/prepare.txt`)
- If the fast model returns broken JSON while preparing (about 1 in 3 tries with a past call included, in testing), Prepare asks once more instead of failing.
- The Recap's call name uses who the call was with when the transcript doesn't name the company.
- **Bug fix: follow-up questions never finished.** The server's stream from Gemini stopped asking for more once a piece arrived with no text (Gemini's last piece only says it's done), so the stream never closed. Questions showed in their half-finished "thinking" style, couldn't be pinned, were missing from the export, and mid-answer questions were blocked until the next request cancelled the old one. On Vercel each request ran until the 60-second limit. It now closes about a second after the last question. (`lib/server.js`) Found while running Kira's scripts through both builds.

## Dec 5, 2026: before and after scorecard
- **`npm run scorecard`** averages every measurement per KPI, before vs after, into `evals/SCORECARD.md`. The data, with a source for each number, is in `evals/scorecard.json`.
- **Before** is Kira's baseline (Run A on build e5d224e, both scripts and three outside testers), saved in `evals/manual/`. **After** so far: Prepare (5.3 s on Vercel, was failing), replies to buyer questions (0.65 s average, 100% handled right in spot checks) and recap time. The rest waits for Run B.

## Dec 5, 2026: Prepare no longer times out on Vercel
- **Bug (found in Kira's baseline eval, Error 504):** Prepare used the smart model for the whole term map. On the free tier that took 54 to 158 seconds even for two short documents, and Vercel stops any request at 60 seconds, so Prepare failed every time on the live link. It only worked locally, where there's no limit.
- **Fix: two passes.** The fast model builds the briefs, term map and questions to ask in about 5 seconds, and Signal is ready. A second pass then asks the top three smart models at once, keeps the first answer and merges in the terms the fast pass missed (about 11 terms become about 20, such as memory pooling, context window and tokens per second per dollar). It has a 45-second deadline; past it, Signal keeps the fast result. In testing it finished in 9 to 16 seconds. (`api/prepare.js`, `app.js`)
- If documents, tags or skills change while a pass is running, its result is dropped. Mid-call, the second pass only adds terms; briefs and questions to ask stay put.
- The eval runner waits for both passes (`#prepareMsg` `data-state="done"`), so runs stay comparable.

## Dec 5, 2026: a top bar that stays put
- **The top bar never changes during a call.** Start live call, Test with audio file and Past calls grey out in place instead of disappearing, so nothing shifts and nothing new appears there.
- **Stop lives in the Transcript header**, next to the title, in red text with a red outline, beside a red **Live** tag with the time elapsed. It is the one place to look to end the call.
- **Talk time** moved from the top bar to the Transcript header, and the **audio file player** moved from under the top bar into the Transcript, so starting a test no longer pushes the page down.
- **Ask now** moved from the top bar to the Next move title row, and shows only during a call.
- **Past calls drops down like Settings** instead of opening a full-height side panel. One menu is open at a time; a click elsewhere or Escape closes it.
- **"Guide questions" is now "Questions to ask"**, in the side panel, Call setup and the Prepare message, so the label says what the list is. Questions from it show "From your questions to ask" in Next move.

## Dec 5, 2026: not in your docs, and past calls
- **Not in docs:** when the other side asks something the rep is expected to answer (product, pricing, support, roadmap) and the documents don't cover it, Next move shows an outlined gray **Not in docs** tag, their question, and one line to hold the point without guessing ("Let me confirm AMD MI300 support and get back to you today."). It follows the Answer rules: pinned until You reply or 45 seconds, then into the live feed. The question goes into the Recap's Open questions unless the rep clearly answered it in the call. Small talk and questions about the other side's own situation still get nothing. Questions that share no words with the documents are now checked too, so these can be caught. (`prompts/answer.txt`, `prompts/recap.txt`, `api/analyze.js`, `app.js`)
- **Past calls:** every call saves itself in this browser as it happens (transcript, who was marked You, the live feed, and the Recap with edits). **Past calls** in the header lists the last 30 by name, with date, length, and whether it was an audio file. Opening one shows it in the after-call layout with a bar above the transcript; edits to its Recap are saved and Copy as CRM notes works. A call cut off by a refresh or crash is listed as "Ended early", and opening it writes the missing recap. Delete asks once more before removing a call. Nothing is sent anywhere new. (`app.js`, `index.html`, `styles.css`)
- **Call name:** the Recap starts with a Call name the AI suggests after the call ("Acme: CXL pooling pilot"). Click it to rename; Enter saves. A name the rep types is never overwritten, and it labels the call in Past calls.
- The export has a `notInDocs` list; `docAnswers` holds only real answers.

## Dec 5, 2026: answers from documents (PRD P1)
- **From your docs:** when the other side asks a question, Signal finds the matching passages in the uploaded documents and shows a short answer to say out loud plus the source file. No matching passage or no clear answer means no card. Answers that would arrive after 30 seconds are dropped. (`logic.js` `findQuestion`, `chunkDocs`, `rankChunks`; `prompts/answer.txt`; `api/analyze.js` mode `answer`; `app.js`)
- Answers appear in the export (`docAnswers`), the debug readout ("Answer from docs") and eval moment coverage.
- New scripted call `sales-06-buyer-questions`: the buyer asks three questions the sample docs answer and one they don't (AMD support), for testing and the demo.
- Generated audio for all six scripted calls.

## Dec 5, 2026: live-help layout
- **Ask next is pinned at the top** and is the only highlighted element, so it is the first place the eye lands.
- **One live feed** under it, newest first, mixes **Answer** and **Concept** items, each tagged with a small pill. Replaces the separate "From your docs" and "Concepts to know" sections.
- **Concepts are glanceable:** three lines collapsed: the term with any acronym spelled out ("CXL (Compute Express Link)"), a bold plain-English takeaway under 10 words, and "Here:" tying it to the call. The arrow on the first line opens extra detail only if it adds something new, plus where it came from and I know this. Prompts (`concepts.txt`, `prepare.txt`) now return `full` and `short`; older term maps fall back to the first words of the explanation.
- **Next move:** the pinned cell at the top holds the one thing to do now. When the other side asks a question your documents answer, the **Answer** is pinned there until you reply (5+ words) or 45 seconds pass, then moves to the live feed. Otherwise it holds the best **Ask** question. Other questions sit underneath ("Or ask" / "Then ask"), one line each, with the reason on hover.
- **New dot:** a small static dot marks anything that arrived in the last 10 seconds. A re-suggested question keeps its first-seen time, so it isn't marked New twice.
- **Colors that say what each row is:** Ask is blue, Answer is green, Concept is amber, in light and dark mode (all at least 5:1 contrast).
- **Speaker colors:** in the transcript, each speaker's name and a thin bar beside their words get their own color (You in blue, then purple, rose, teal and brown for others).
- **Mark yourself reminder:** when speakers come from one feed (test file, or a tab without your mic), a note above the transcript asks you to click your name, for up to 60 seconds or until you do. Speaker names are underlined meanwhile.
- **Local testing:** `npm run dev` runs the app and its API on your laptop with keys from `.env.local` (see `.env.local.example`).
- **Help panel no longer overlaps:** sections keep their natural height and the column scrolls; Next move stays pinned at the top while the feed scrolls under it.
- **One-line answers:** answers are now a glanceable line under 15 words ("Yes, our 30-day pilot is free."), with no pitch or extras. Dismiss on answers appears on hover, like Pin and Dismiss on questions.
- **No answers to your own questions:** when you mark a speaker as You, any answers Signal made for that speaker's questions are removed.
- Questions the AI wraps in [brackets] are cleaned up.
- **One Recap instead of call notes plus recap:** a single section holds the summary, the call notes and open questions. It fills in during the call and is rewritten once after it. Every line is editable inline; sections the rep edits are never overwritten; Copy as CRM notes uses the edits.
- **Open questions:** the recap lists what the other side asked that wasn't answered in the call, plus anything the rep promised to check or send. Signal passes the questions it detected, and which ones it answered on screen, to the recap prompt.
- **After the call:** Next move and the live feed fold away, the Recap opens, and "thinking…" no longer lingers (text that arrives after Stop doesn't start new questions or answers).
- **Less noise:** "Using backup model" shows only with Show debug info on.
- **Narrow windows:** fixed help sections overlapping each other when Signal is in a half-screen window.

## Nov 28, 2026: review fixes
- **Security:** the eval-only transcription override now only accepts a test server on the same machine, so a crafted link can't redirect call audio.
- **Live calls:** the transcription token is requested after you pick the tab, so a slow pick no longer breaks the call.
- **Backup model:** Signal returns to the main Gemini model after 30 seconds instead of staying on the backup.
- **Rate limits:** while every model is cooling down, each retry makes one upstream call instead of up to four.
- **Click to source:** cards and questions created from live text can still jump to their source after the sentence is finalized.

## Nov 28, 2026: improvement spec (P0, P1, P2)

### P0: correctness and reliability
1. **Live text no longer garbles.** Interim and final text are kept separate. Interim text is replaced whole on each update and shown in a lighter tone; final text is never changed by a late interim message. Speaker splitting only runs on final words. (`app.js`, `logic.js`)
2. **Speakers in file and tab mode.** Speakers show as Speaker 1 / 2 until you click one to mark them as You. One sentence is never split across speakers, unclear fragments under 3 words merge forward, and a pause over 1.5 s starts a new block. (`logic.js` `buildBlocks`, `app.js`)
3. **Rate limits recover on their own.** Automatic retries with backoff and jitter, server-side fallback to the next model, a request budget, and a header status chip ("Retrying…", "Using backup model") that clears itself. (`app.js` `ai()`, `lib/server.js`)
4. **Latency resets per run** and shows p50 / p95. The long-running log stays in Copy latency log and the export. Added a "Words on screen" measurement.

### P1: output quality
5. **Questions**: grounded in the last 60 seconds plus call notes, each with a quote from the transcript and a "why now" under 10 words. No assumed pain, budget or decisions; no repeats; targets the uncovered part of the active skill's framework (MEDDICC on sales when switched on, STAR in recruiting). The top question only changes when a candidate scores clearly higher, after 45 s, or if it was asked or dismissed. (`prompts/questions.txt`, `logic.js` `chooseQuestions`)
6. **Concept cards**: relevance-scored against the call (trivia dropped), each with "what it is" and "what it means here". Tags: From call, From docs, General. 3 visible, older ones fold away. "I know this" hides a term for good. (`prompts/concepts.txt`, `api/analyze.js`)
7. **Sample docs pack**: fictional product one-pager and battlecard in `evals/fixtures/_docs/`, loaded by every sales fixture.
8. **Eval harness**: `npm run eval` plays fixtures through the real app and scores WER, interim WER, speaker accuracy, moment coverage and time to card, question churn, judged question quality and card precision, latency p50 / p95 and reliability. Results and a markdown comparison go to `evals/results/`; regressions past `evals/thresholds.json` fail the run. 5 scripted sales calls plus a slot for the podcast clip. Runs at 1x speed (AssemblyAI throttles faster audio).
- **Accuracy**: the term map is sent to AssemblyAI as key terms (falls back automatically if rejected).

### P2: features and polish
9. **Call notes** update during the call (categories per call type in `skills/index.json`). After Stop, a recap with **Copy as CRM notes**.
10. **Question lifecycle**: suggested questions you ask move to Earlier questions marked Asked. Pin and Dismiss on hover, logged as feedback in the export.
11. **Traceability**: click a question or concept to highlight its source text in the transcript.
12. **Call signals**: talk-time bar in the header; objection and competitor badges in the transcript (folded into the notes request to save AI calls).
13. **Transcript**: a block per speaker change or pause, with a timestamp; Jump to live when scrolled up.
14. **Debug info** hidden behind Settings → Show debug info. **Export session** added there.
15. **Status** messages moved to the header chip.
16. Kept navy and glacier blue; the red recording dot is the only accent (Stop is now neutral).

### Tooling
- `npm test` (logic) and `npm run test:ui` (browser, fake backend); GitHub Actions runs both on every push and evals on demand.
- Vercel skips `npm install` (the app has no runtime dependencies), so the test tools don't slow deploys.
