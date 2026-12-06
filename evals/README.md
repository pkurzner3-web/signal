# Signal evals

Repeatable tests that play scripted calls through the real app and score the result, so every change can be compared with the last run.

## What it measures

| Metric | Meaning | Better |
|---|---|---|
| `final_wer` | Word error rate of the final transcript vs the script | Lower |
| `interim_wer` | How wrong live (in-progress) text was vs the final text of the same turn | Lower |
| `speaker_accuracy` | Share of turns attributed to the right speaker | Higher |
| `moment_coverage` | Share of key moments (pain, budget, timeline, decision maker, objection, competitor) followed by a relevant question or card within 15 s | Higher |
| `time_to_card_median_s` | Seconds from a key moment to that question or card | Lower |
| `term_cards_found`, `term_card_median_s` | For fixtures with `"term"` moments (Kira's scripts): share of the script's technical terms that got a concept card within 30 s, and seconds from the word being spoken to its card | Higher, lower |
| `doc_question_right`, `doc_question_s` | For fixtures with a `"doc_question"` moment: did Signal reply the way `meta.json` `expect.doc_question` says (`answer` from the docs, or `not_in_docs`), and how fast | Higher, lower |
| `churn_per_min` | How often the top question changed | Lower |
| `q_repeat_rate` | Share of shown questions that repeat one shown earlier in the call | Lower |
| `q_echo_rate` | Share of shown questions that hand the other side's own question back to them | Lower |
| `basic_cards` | Concept cards for terms on the call type's basics list (`skills/index.json`), which the rep already knows | Lower |
| `late_cards_dropped` | AI concept cards dropped because they'd have shown more than 10 s after the term was said | Lower |
| `items_per_min` | Questions, cards and answers shown per minute. Lower with the same coverage means less to read for the same help | Lower |
| `question_quality_mean`, `question_quality_pct4` | Judge score 1 to 5 (grounded, non-presumptive, not redundant, advances discovery) and share scoring 4 or more | Higher |
| `card_precision` | Share of concept cards the judge says were worth showing | Higher |
| `*_p50_ms`, `*_p95_ms` | Latency per stage: words on screen, final text, cards, questions start and done | Lower |
| `error_rate`, `rate_limited`, `backup_model` | Reliability counters | Lower |

## Before and after scorecard

`scorecard.json` logs every measurement we take (automated runs, Kira's hand-scored runs in `manual/`, and spot checks), each with its source. `npm run scorecard` averages them per KPI, before vs after, and writes `SCORECARD.md`, a table you can paste into the brief. Add new numbers to `scorecard.json` as you measure them.

Fixtures `kira-s1-inference-cost` and `kira-s2-rag-compliance` are Kira's two Run A scripts, word for word, voiced by the Mac (so the audio is not her recording). They let the old and new builds be compared automatically; `manual/RUN-B-CHECKLIST.md` is the hand-scored version for Kira.

To score an older build, check it out in a separate folder (`git worktree add ../signal-v1 e5d224e`), copy in `scripts/dev-server.mjs`, link `.env.local`, start it with `PORT=3100 node scripts/dev-server.mjs` and run `npm run eval -- --url=http://localhost:3100`. The runner handles both the old single upload box and the new two-part Call setup.

## Buyer-question test

`npm run eval:answers` sends the 22 buyer lines in `answers/questions.json` through the same steps the app uses (find the question, pick passages from the two Lumora sample docs, ask the AI) and checks each against what should happen: an answer from the docs, **Not in docs**, or nothing (small talk, a check-in, a statement). It prints accuracy, made-up answers and timing, and saves `results/answers-*.json`. Needs `SIGNAL_PASSCODE`; points at `http://localhost:3000` unless you pass `--url=`.

## One-time setup (on a Mac)

1. Install Node.js 22 from nodejs.org.
2. In the repo folder: `npm install`, then `npx playwright install chromium`.
3. Generate the fixture audio with the Mac's built-in voices: `npm run make-audio`. This writes `audio.wav`, `transcript.gold.json` and `moments.gold.json` into each fixture. Commit them so CI can use them.

## Run

```
SIGNAL_PASSCODE=yourpasscode npm run eval
```

Options:

- `-- --only=sales-01-inference-startup` runs one fixture
- `-- --model=<gemini model id>` compares a specific Gemini model
- `-- --judge=gemini` scores question and card quality with Gemini (needs `GEMINI_API_KEY`). Gemini grading Gemini can be generous, so treat it as a trend line.
- `-- --judge=export` saves `judge-input.json` with every question and card in context, so Claude or a teammate can grade it independently
- `-- --headed` shows the browser while it runs
- `SIGNAL_URL=...` tests a Vercel preview link instead of the live site

Each run writes `results/<time>-<model>.json`, a markdown summary next to it, and the raw exported sessions in a folder. The runner compares with the previous results file and exits with an error if a metric got worse by more than the limit in `thresholds.json`.

## Run in GitHub (no laptop needed)

1. In the GitHub repo: **Settings**, then **Secrets and variables**, then **Actions**. Add `SIGNAL_PASSCODE` and `GEMINI_API_KEY`.
2. Open the **Actions** tab, pick **Eval**, click **Run workflow**. Results download from the run page under **Artifacts**.

## Notes

- Audio plays at normal speed. AssemblyAI's live API throttles audio sent faster than about real time, so 4x replay isn't possible through the live pipeline.
- Live transcription and AI output vary a little between runs. Compare trends across a few runs before acting on a small change.
- Each full run uses a few cents of AssemblyAI credit and counts against Gemini's free-tier limits.
- `fixtures/_docs/` holds a fictional product one-pager and battlecard. Every sales fixture loads them, so the "from your docs" path is tested on each run.
- To add a fixture: copy a `sales-0x` folder, edit `script.json` (mark key moments on the turns where they happen, with keywords a good question or card would mention), then run `npm run make-audio -- <folder>`.
- `offdomain-podcast/` is for your own podcast clip. See its README.
