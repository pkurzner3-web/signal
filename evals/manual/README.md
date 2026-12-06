# Manual eval runs

Hand-scored runs against the PRD v1.1 rubric, using the Signal Eval scorecard page (it lives in the team Google Drive folder). Each JSON file here is the scorecard's saved data, so the numbers in `../scorecard.json` can be traced back to the run.

| File | Who | Build | What |
|---|---|---|---|
| `2026-12-05-kira-run-a.json` | Kira | `main` e5d224e (Nov 27) | Run A, the baseline: two scripted sales calls (inference cost; RAG and compliance) played as audio in test mode, Hybrid context, `?model=gemini-3.5-flash-lite` because the default model timed out building the term map. Plus three outside testers. |

To compare fairly, Run B ("After refinement") should play the same two audio files on the new build, in the same browser and settings.

Kira's summary and tester quotes are in the Drive doc "EVAL RESULTS - BASELINE". In it, "Call 1" and "Call 2" are two saves of the same run: use the Call 2 block, which covers both scripts.

The JSON's spec answers are from Kira's first save; her second save (the "Call 2" block) rated more spec checks: 3 pass, 3 warn, 3 fail of 9, so 50%. `../scorecard.json` uses the second save. Two of those checks (one card on screen, delayed label) no longer apply to v2 by design, so the scorecard lists them as NA and compares the other 7 (64% before). Recomputed with Kira's own scoring rules, her overall becomes 84 instead of 83.

| File | Who | Build | What |
|---|---|---|---|
| `2026-12-06-claude-second-rater.json` | Claude | e5d224e and claire-features | Second rater on the automated runs of Kira's two scripts: every concept card and follow-up question graded on Kira's scale, with a reason for each so-so or wrong. |
| `RUN-B-CHECKLIST.md` | for Kira | claire-features | Step-by-step Run B, so it matches Run A. |
