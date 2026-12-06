# Signal: before and after scorecard

Before: build e5d224e (Nov 27, before Phase 3 refinement), scored by Kira on Dec 5 with her two scripted sales calls (Run A), plus Claude's timing of the old Prepare step. After: branch claire-features (Phase 3 refinement, final build of Dec 6: Your context and Call setup, stream fix, faster cards for jargon, quality over quantity). Kira's hand-scored Run B is still to do.

Each cell is the average of every measurement taken so far (sources in `evals/scorecard.json`). "Not measured yet" means the after run still has to be done. "About the same" means a move under 2 points, or under 10%, which is within run-to-run noise at this sample size.

## Headline

| KPI | Better if | Before | After | Change |
|---|---|---|---|---|
| Overall eval score (out of 100) <br><sub>Kira's PRD v1.1 scorecard; robustness not yet tested. Kira's run scored 83; 84 leaves out the two spec checks that no longer apply (see Not comparable)</sub> | higher | 84 | not measured yet |  |
| Cards and questions rated useful <br><sub>PRD goal: at least 50%</sub> | higher | 56% | not measured yet |  |
| Prepare works on the live Vercel link | higher | 0% | 100% | Better: +100 pts |

## Speed

| KPI | Better if | Before | After | Change |
|---|---|---|---|---|
| Prepare (briefs, term map, questions to ask) <br><sub>Vercel stops requests at 60 s</sub> | lower | 85 s, plus failed runs | 5.1 s (avg of 4) | Better: -79 s (94% less) |
| Live transcript lag (end of speech to final text) <br><sub>Spec: under 2 s</sub> | lower | 0.27 s (avg of 5) | not measured yet |  |
| Concept card time (term spoken to card) <br><sub>Spec: under 5 s. Before values are Kira's estimates, not timed</sub> | lower | 7.5 s (avg of 2) | not measured yet |  |
| Follow-up questions time <br><sub>Spec: up to 30 s</sub> | lower | 2.4 s (avg of 3) | not measured yet |  |
| Reply to a buyer question from your docs (answer or Not in docs) <br><sub>AI step only, real AI, sample docs. On Kira's scripts, from the start of the question to the card: 4.3 to 4.6 s (includes waiting for the buyer to finish talking)</sub> | lower | Didn't exist | 0.66 s (avg of 8) | New |
| Recap after Stop <br><sub>Smart model, full transcript</sub> | lower | not measured yet | 29 s (avg of 3) | No before number |

## Transcript accuracy

| KPI | Better if | Before | After | Change |
|---|---|---|---|---|
| Words transcribed wrong | lower | 1.5% (avg of 2) | not measured yet |  |
| Speaker labels right | higher | 100% (avg of 2) | not measured yet |  |
| Technical terms transcribed right | higher | 100% (avg of 2) | not measured yet |  |

## Help quality

| KPI | Better if | Before | After | Change |
|---|---|---|---|---|
| Concept cards rated useful | higher | 64% (avg of 2) | not measured yet |  |
| Technical terms with no card | lower | 7% (avg of 2) | not measured yet |  |
| Follow-up questions rated useful | higher | 50% (avg of 2) | not measured yet |  |
| Follow-up questions rated wrong | lower | 22% (avg of 2) | not measured yet |  |
| Left-over questions from an earlier topic <br><sub>All were rated wrong</sub> | lower | 17% (avg of 2) | not measured yet |  |
| Buyer questions handled right (answer, Not in docs, or nothing for small talk) | higher | Didn't exist | 99% (avg of 5) | New |

## Spec, robustness and testers

| KPI | Better if | Before | After | Change |
|---|---|---|---|---|
| PRD spec checks <br><sub>Pass = 1, warn = 0.5, fail = 0. Only the 7 checks that still apply to both builds (Kira scored 9; 50% across all 9)</sub> | higher | 64% | not measured yet |  |
| Robustness checks run (of 15) | higher | 0% | not measured yet |  |
| Second rater (Claude): concept cards rated useful <br><sub>Same audio and docs through both builds. Grades in evals/manual/2026-12-06-claude-second-rater.json</sub> | higher | 75% | 60% | Worse: -15 pts |
| Second rater (Claude): follow-up questions rated useful <br><sub>No before: on the old build no question set finished, so none were kept to rate</sub> | higher | not measured yet | 31% | No before number |
| Second rater (Claude): follow-up questions rated wrong | lower | not measured yet | 31% | No before number |
| Outside testers: items rated useful <br><sub>3 testers, directional</sub> | higher | 37% | not measured yet |  |
| Outside testers: very disappointed without it <br><sub>Course benchmark 40%</sub> | higher | 33% | not measured yet |  |

## Kira's two scripts, automated (same audio through both builds)

| KPI | Better if | Before | After | Change |
|---|---|---|---|---|
| Words transcribed wrong | lower | 7.5% (avg of 4) | 6.5% (avg of 4) | About the same |
| Speaker labels right | higher | 100% (avg of 4) | 100% (avg of 4) | No change |
| Live transcript lag (end of speech to final text) <br><sub>Median per call</sub> | lower | 0.77 s (avg of 4) | 0.80 s (avg of 4) | About the same |
| Script's technical terms that got a concept card <br><sub>Within 30 s of the word</sub> | higher | 50% (avg of 4) | 54% (avg of 4) | Better: +4 pts |
| Concept card time (word spoken to card) <br><sub>Timed, not estimated. Spec: under 5 s. Median over the terms that got a card. Before the jargon trigger the final build measured 3.2 s (2 runs): it found more of the harder terms, and cards still waited for 18 words or the end of the turn</sub> | lower | 2.3 s (avg of 4) | 2 s (avg of 4) | Better: -0.32 s (14% less) |
| Follow-up questions start (end of turn to first words) | lower | 1.1 s (avg of 4) | 1.1 s (avg of 4) | About the same |
| Follow-up question sets that finish and can be used <br><sub>Before: the stream never closed, so questions stayed half-done (see Changelog, Dec 6)</sub> | higher | 0% (avg of 4) | 100% (avg of 4) | Better: +100 pts |
| Buyer's last question handled right <br><sub>Script 1 is in the docs (answer); script 2 isn't (Not in docs)</sub> | higher | Didn't exist | 100% (avg of 4) | New |

## Not comparable (changed by design)

Left out of the comparison: v2 changed these on purpose, so a before and after number would not mean the same thing.

| KPI | Before | After | Why it is NA |
|---|---|---|---|
| Spec: only one concept card on screen at a time | NA | NA | v2 keeps a short stack of recent cards on purpose so the rep can glance back. Kira marked it fail on v1 |
| Spec: slow items labeled delayed | NA | NA | v2 shows each item in its own place when it's ready (Next move, Questions to ask) instead of a delayed tag. Kira marked it fail on v1 |

## Quality over quantity (Dec 6). Before = the build just before this change, not v1

| KPI | Better if | Before | After | Change |
|---|---|---|---|---|
| Questions that repeat one shown earlier <br><sub>Before also counts a question re-suggested while still on screen (logged twice, not visible to the rep). The second rater graded from the same log, so some of its 5 repeats in 16 may not have been visible either</sub> | lower | 9.1% | 0% | Better: -9 pts |
| Questions that hand the buyer's own question back | lower | 0.9% | 0% | About the same |
| Concept cards for basics the rep knows (per call) | lower | 0.92 | 0 | Better: -0.92 (100% less) |
| Questions, cards and answers shown per minute <br><sub>Less to read for the same help</sub> | lower | 22 | 17 | Better: -5.2 (23% less) |
| Questions shown per call | lower | 7.5 | 5.5 | Better: -2 (27% less) |
| Script's technical terms that got a card <br><sub>Wide run-to-run spread: 29% to 86% per script run before, 43% to 71% after; none of the 14 terms is on the basics list</sub> | higher | 57% | 52% | Worse: -5 pts |
| Concept card time (word spoken to card) <br><sub>Gemini was slower this morning for both builds, so compare within this table only</sub> | lower | 3 s | 3.2 s | About the same |
| Follow-up questions start (in the app) <br><sub>Timed directly with the same request 10 times each, alternating, the new prompt was not slower (0.9 s vs 1.6 s median)</sub> | lower | 1.4 s | 1.8 s | Worse: +0.34 s (24% more) |
| Buyer's last question handled right | higher | 83% | 100% | Better: +17 pts |

_Generated by `npm run scorecard`. Edit `evals/scorecard.json`, not this file._
