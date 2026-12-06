# Signal

Live meeting copilot for the LTV final project. Signal transcribes a call with speaker labels, explains technical terms as they come up, suggests follow-up questions grounded in what was said, and keeps call notes, using the conversation, your documents and the meeting's skills.

## How to use it

1. Open the Signal link in **Chrome** and enter the team passcode.
2. **Pick the call type** next to the Signal name: **Sales call** or **Recruiting interview**. Each type has its own skills, documents, labels and note categories.
3. **Your context** (top bar, used on every call, set up once):
   - **Your product and company**: product one-pagers, technical FAQs, pricing and your discovery checklist. The only place Signal takes answers from.
   - **About you**: a few lines on your style and goals ("New AE. Goal this quarter: 3 pilots."). It shapes suggested questions and briefs, and is never used to answer the buyer.
4. **Call setup** (top bar, for the call you're about to have), then click **Prepare for the call**:
   - **What's this call for?** **Discovery** (learn their technical needs, pain and buying process) or **Qualification** (MEDDICC on top of discovery). This picks the skills Signal coaches with, and is saved with the call.
   - **Who's this call with?** (a company or person) and **What you know about them** (emails, LinkedIn, articles). When the call ends these are saved with it in Past calls and cleared for the next call.
   - **Past calls with the same account**: type the same name and Signal says how many past calls it found. Prepare reads their recaps, so the account brief starts with where things stood, and **questions to ask** start with lines that close the loop on what was left open (marked **Last call**). The first Next move of the call is the top one.
   - Prepare builds two short briefs, a term map (so explanations show instantly and transcription gets technical words right) and a list of **questions to ask** pulled from any interview guide or discovery checklist you upload. It's ready in about 5 seconds; a second, more thorough pass then adds terms in the background (usually 10 to 20 seconds, never more than 45).
   - Recruiting works the same way: the role goes in Your context; the candidate and **What's this interview for?** (behavioral, technical or both) go in Call setup.
5. Start one of these:
   - **Start live call**: Chrome asks what to share. Pick the browser tab with your Zoom, Google Meet or Teams call and turn on **Share tab audio**. Then allow the microphone. Your mic is labeled **You**. Wear headphones so your mic doesn't pick up the other side.
   - **Test with audio file**: plays a recording through Signal. Speakers show as **Speaker 1, Speaker 2**. Click a speaker's name to mark them as **You**; everyone else becomes the other side. A reminder above the transcript asks you to do this for the first 60 seconds: until you do, Signal can't tell when you've replied.
6. During the call:
   - **Transcript**: live text appears in a lighter tone until it's final. A new block starts when the speaker changes or after a pause. If you scroll up, **Jump to live** brings you back.
   - **Next move** (pinned at the top): one highlighted cell that says what to do now.
     - **Answer**: when the other side asks a question your uploaded documents answer ("Does it work with vLLM?"), a short answer you can say and the file it came from. It stays here until you reply (or 45 seconds), then moves down to the live feed. Works as soon as documents are added; Prepare is not required.
     - **Not in docs**: when they ask something you'd be expected to answer (your product, pricing, support) and the documents don't cover it, a line to hold the point without guessing ("Let me confirm AMD MI300 support and get back to you today."). It goes into the Recap's Open questions unless you answer it in the call. Small talk and questions about their own situation get nothing.
     - **Ask**: otherwise, the best follow-up question, with a short reason tied to what was said. Click it to see the words it builds on.
     - Under it, **Or ask** (or **Then ask** while an answer is pinned) lists up to two more questions, only when they're strong (the AI rates them 4 or 5 out of 5), one line each; hover for the reason, **Pin** or **Dismiss**. The top question only changes when a clearly better one comes along. A question that was already suggested, that you already asked, or that repeats the other side's own question back to them is never shown again. When you ask a suggested question, it moves to **Earlier questions** marked Asked.
   - **Live feed** (under Next move, newest first), with a tag on each item:
     - **Answer**: answers that have left the Next move cell.
     - **Concept**: the term (acronyms spelled out), a bold one-line meaning in plain English, and **Here:** what it means in this call. The arrow opens more detail, where it came from (**From call**, **From docs** or **General**) and **I know this** to stop seeing it. Terms from your documents' term map show the moment they're said. Acronyms and model names (VPC, SOC2, INT8) get a card in about 2 seconds; other terms come after a few more words or when the speaker pauses. A card that would show more than 10 seconds after the term is dropped. Basics the rep already knows (latency, inference, GPU, hallucination) never get a card; the list is `basics` in `skills/index.json`.
     - Click an item's question or term to see where it came up. Older items fold into **Earlier**.
   - **New dot**: anything that arrived in the last 10 seconds has a small dot beside it, so you can see what changed since you last looked.
   - **Questions to ask**: the questions from your uploaded guide or checklist, ticked off as you ask them.
   - **Recap**: one section with the summary, call notes (pain points, people, tools and competitors, timeline and next steps, or strengths and concerns for interviews) and open questions. It fills in during the call; objections and competitor mentions also get a small badge in the transcript.
   - The **Transcript header** holds everything about the call itself: **Live** with the time elapsed, **Stop** (red), and **talk time** (You vs the other side). With an audio file, its player sits just under it. **Ask now** (top right of Next move) gets new questions on demand.
   - The top bar never changes during a call: Start, Test with audio file and Past calls grey out until the call ends. It shows a small status message if the AI is retrying. Backup-model use shows only with **Show debug info** on.
7. Click **Stop** (next to the Transcript title) when done. Next move and the live feed fold away and the **Recap** opens: Signal names the call (click **Call name** to rename it), rewrites the recap from the full call and lists **Open questions** (what they asked that you didn't answer, and what you promised to send). Click any line to edit it; press Enter for a new bullet. Sections you edit are never overwritten. **Copy as CRM notes** copies it with your edits.
8. **Past calls** (top bar, drops down like Settings) lists your recent calls. Each call saves itself as it happens, so a refresh or a forgotten copy loses nothing. Open one to read the transcript, edit its Recap and copy the CRM notes. **Close** on the bar above the transcript clears the screen; **Delete** in the list removes a call for good. Signal keeps the last 30.

Documents, briefs, the term map, questions to ask, "I know this" terms and past calls are saved in your own browser only (separately for each call type). This call's documents are saved with the call once it ends. Clearing the browser's site data, or switching browsers or laptops, starts fresh.

## Debug info and session export

**Settings → Show debug info** (off by default) shows, for the current run only:

| Readout | What it measures |
|---|---|
| Words on screen | Time from speech to live text appearing |
| Final text | Time from speech to final text (includes waiting for a pause) |
| Card from docs / Card from AI | Time to show an explanation |
| Answer from docs | Time from the other side's question to an answer card (dropped if over 30 s) |
| Questions start / done | Time from the trigger to the first words and to all 3 questions |

Each shows p50 / p95 (typical and worst-case), plus request, retry, rate-limit, backup-model and error counts. **Copy latency log** copies every measurement across runs as CSV. **Export session** downloads everything from the run as JSON (transcript, questions with timing, cards, notes, recap, feedback, latency) for benchmarking.

**Settings → Context sent to the AI** switches between **Hybrid** (default: term map, last 60 seconds and call notes) and **Full transcript** (for comparison).

## Reliability

- AI requests retry automatically with backoff (about 0.5, 1, 2 and 4 seconds) on busy or rate-limit errors, then pause for 15 seconds.
- If a Gemini model is busy, the server switches to the next one for 30 seconds, then returns to the main model. With **Show debug info** on, the header shows "Using backup model" meanwhile.
- A request budget (about 14 a minute) keeps cards, questions and notes under Gemini's free-tier limits; questions get priority.

## Run it on your laptop

1. Copy `.env.local.example` to `.env.local` and fill in a Gemini key (aistudio.google.com/apikey), an AssemblyAI key (assemblyai.com dashboard) and any passcode. `.env.local` is never committed.
2. `npm run dev`, then open http://localhost:3000 in Chrome.

## Tests and evals

- `npm test`: fast checks of the shared logic (speaker blocks, quotes, question parsing and stability, stats). No setup needed beyond Node.js.
- `npm run test:ui`: runs the app in a headless browser against a fake backend.
- `npm run eval`: plays scripted calls through the live app and scores transcription, speakers, question quality, coverage of key moments, churn and latency. See `evals/README.md`.
- GitHub runs the tests on every push (the **Actions** tab). Evals run on demand there too.

## How to change things (no coding needed)

- **Prompts**: edit the text files in `prompts/`. Words in `{{double braces}}` are filled in by the app; keep them.
  - `prepare.txt`: briefs, term map and questions to ask from documents
  - `concepts.txt`: concept cards
  - `questions.txt`: follow-up questions
  - `summary.txt`: call notes, objection and competitor signals
  - `recap.txt`: the post-call recap (summary, notes and open questions)
  - `coverage.txt`: decides which questions to ask or suggested questions you've asked
  - `answer.txt`: answers the other side's questions from your documents
- **Call types and skills**: `skills/index.json` lists each call type (label, what the other side is called, document tags, note categories, skills, and `basics`: terms the rep already knows, which never get a concept card). To add a skill, add a file to `skills/` and list it under a call type with `"on": true` or `false`. Skill format:

```
---
name: MEDDICC
meeting_types: [sales]
documents: []
---
Goal: ...
Listen for: ...
Question style: ...
Flag: ...
```

- **Speed settings**: the `CONFIG` block at the top of `app.js`.

To edit on GitHub: open the file, click the pencil icon, make the change, click **Commit changes**. Vercel redeploys in a minute or two. Or ask Claude to make the change and upload the files it gives you.

## Setup (already done once)

Vercel → Project → Settings → Environment Variables:

| Name | Value |
|---|---|
| `ASSEMBLYAI_API_KEY` | AssemblyAI key |
| `GEMINI_API_KEY` | Gemini key from Google AI Studio |
| `APP_PASSCODE` | team passcode |

Optional: `GEMINI_FAST_MODEL` and `GEMINI_SMART_MODEL` to force specific Gemini models. Otherwise Signal picks the newest Flash-Lite (fast) and Flash (smart) models your key can use.

After changing a variable, go to **Deployments**, click **⋯** on the latest one, then **Redeploy**.

## Files

| Path | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app screen and its logic |
| `logic.js` | Pure helpers shared by the app, tests and evals |
| `audio-worklet.js` | Converts audio into the format AssemblyAI expects |
| `api/token.js` | Short-lived AssemblyAI token for the browser |
| `api/prepare.js` | Documents into briefs, term map and questions to ask |
| `api/analyze.js` | Cards, questions, coverage, call notes and recap |
| `api/auth.js` | Passcode check and setup status |
| `lib/server.js` | Shared server code: Gemini model choice and fallback |
| `prompts/`, `skills/` | Editable text |
| `tests/` | Unit and browser tests |
| `evals/` | Eval runner, fixtures and results |

## Known limits

- Chrome only. Capturing a tab's audio needs Chrome; use Zoom, Meet or Teams in the browser, not the desktop app.
- Speaker detection on a single audio feed is beta at AssemblyAI. The first one or two turns can be wrong.
- If AssemblyAI rejects the term-map words, Signal reconnects without them automatically.
- Google may review free-tier Gemini inputs, so upload only public material.
- Scanned PDFs (images of text) can't be read.
