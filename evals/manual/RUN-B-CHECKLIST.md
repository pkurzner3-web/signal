# Run B checklist (for Kira)

Run B is the "After refinement" run. It repeats your Run A on the new build so we can put the two side by side. The goal is the same setup as Run A, so the only thing that changed is Signal itself. About 30 minutes.

## Before you start

1. Open your Signal Eval scorecard page and click **Run B** at the top. Run A stays as it is.
2. In Setup, fill in:
   - Build: `claire-features` (Claire will send the preview link)
   - Changes: "Phase 3 refinement. Default model, no ?model= in the link."
   - Environment: the same as Run A (Chrome on Mac, test audio file, Hybrid).
3. Open the preview link Claire sends. Use it as it is: **don't add `?model=`** this time. That was the workaround for the old Error 504, which is fixed.
4. Use the **same two audio files** you played in Run A (Sales call 1: inference cost, and Sales call 2: RAG and compliance). New recordings would make the numbers not comparable.

## Set up the call

1. Click **Your context** in the top bar and add your company or product document under **Your product and company**. Leave **About you** empty, so Run B matches Run A.
2. Click **Call setup**:
   - **What's this call for?** Leave it on **Discovery** (the same skill Run A used).
   - Add the account document under **What you know about them**.
3. Click **Prepare for the call**. It should say **Ready** in about 5 seconds. A second pass may keep adding terms for up to 45 seconds; wait until the message stops changing.
4. Write down how many seconds Prepare took (a phone stopwatch is fine). It goes in the Notes box in Setup.

## Play each script

For each audio file:

1. Click **Test with audio file** and pick the audio.
2. When your voice (the rep) first shows up in the Transcript, click the speaker name next to it so it reads **You**.
3. Watch and fill in the same boxes as Run A:
   - **Latency:** live transcript lag, concept card time, follow-up questions time.
   - **Accuracy:** word errors, speaker labels right, each technical term heard right.
   - **Cards:** rate each concept card Useful, So-so, Wrong, or No card.
   - **Follow-up questions:** these now live under **Next move** and **Questions to ask**. Rate the top three after each buyer turn, the same as before. If a question is left over from an earlier topic, rate it Wrong and write "left over" in the note, like you did in Run A.
   - **Answer from documents:** each script ends with a buyer question (KV cache management; PII redaction before embeddings). Signal now does one of two things:
     - shows an answer with the source file: rate it Useful if it's right, Wrong if it isn't in the documents;
     - shows a **Not in docs** card with a line to say and a follow-up: rate it Useful if the documents really don't cover it, Wrong if they do.
4. Click **Stop**. When the Recap appears, check its **Open questions**: does the buyer's last question show up there if Signal couldn't answer it? Write yes or no in the note.

## Spec checks

Rate them the same way as Run A, with two changes:

- Mark **Card format** as **N/A**, note: "v2 shows a short stack of cards on purpose."
- Mark **Delayed tier is labeled** as **N/A**, note: "v2 shows slow items in their own place instead of a delayed tag."

We changed these two on purpose, so they're left out of the before and after for both runs. If you have time, also try the four P0 checks we didn't get to in Run A.

Robustness is yours to plan, so it isn't covered here.

## When you're done

1. In your scorecard page, save the data the same way you did for Run A (the JSON file), and copy the Results text.
2. Put both in the team Drive folder, named `Run B - after refinement`.
3. Send Claire the link. She'll add the numbers to the before and after scorecard.

## If something goes wrong

- **Passcode doesn't work:** wait a minute and try again, then message Claire.
- **Prepare says failed:** try once more. If it fails again, take a screenshot and keep going with the call; write it in the Notes.
- **No transcript appears:** check that the audio file is one of the two from Run A, then reload the page.
