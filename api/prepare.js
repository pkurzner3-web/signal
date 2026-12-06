// Before the call: turns uploaded documents into an Account brief, a Team brief and a glossary (the term map).
import { checkPasscode, json, errorResponse, readBody, loadPrompt, fill, clip, geminiJson, pickModels } from '../lib/server.js';

const SMART_DEADLINE_MS = 45000;

export async function POST(request) {
  const denied = checkPasscode(request);
  if (denied) return denied;
  try {
    const body = await readBody(request);
    const docs = Array.isArray(body.docs) ? body.docs : [];
    const pastCalls = clip(body.pastCalls, 8000);
    if (!docs.length && !pastCalls) return json({ error: 'Add at least one document first.' }, 400);

    const tags = Array.isArray(body.docTags) ? body.docTags : [];
    const tagOf = (id) => tags.find((t) => t.id === id) || { label: id || 'Document', side: 'other' };
    const otherTags = tags.filter((t) => t.side === 'other').map((t) => `[${t.label}]`).join(', ') || '[Account]';
    const ourTags = tags.filter((t) => t.side === 'ours').map((t) => `[${t.label}]`).join(', ') || '[Team]';

    const documents = docs
      .map((d) => `### [${tagOf(d.tag).label}] ${String(d.name || 'Untitled').slice(0, 120)}\n${clip(d.text, 60000)}`)
      .join('\n\n');

    const prompt = fill(await loadPrompt('prepare'), {
      meeting_type: clip(body.meetingType || 'Sales discovery', 80),
      other_label: clip(body.otherLabel || 'the other side', 40),
      other_tags: otherTags,
      our_tags: ourTags,
      skill: clip(body.skill, 6000),
      documents: clip(documents, 200000) || '(none)',
      call_with: clip(body.callWith, 120) || '(not given)',
      about: clip(body.about, 1000) || '(not given)',
      past_calls: pastCalls || '(none)',
    });

    const prefer = typeof body.model === 'string' ? body.model.slice(0, 80) : undefined;
    const opts = { prompt, maxTokens: 8000, temperature: 0.2 };
    let model, data;
    if (body.quality !== 'smart') {
      // Fast pass (the default): about 5 seconds.
      // The fast model now and then returns broken JSON for a long term map: ask once more before giving up.
      try {
        ({ model, data } = await geminiJson({ ...opts, tier: 'fast', prefer }));
      } catch (e) {
        if (!/valid JSON/i.test(e.message)) throw e;
        ({ model, data } = await geminiJson({ ...opts, tier: 'fast', prefer }));
      }
    } else {
      // Smart pass: finds more terms, but on the free tier one smart model can take 12 to 160 seconds for the
      // same request. Ask the top few at once and keep the first answer, with a deadline well inside Vercel's
      // 60-second limit. Past it, the app quietly keeps the fast pass.
      const models = await pickModels();
      const picks = prefer ? [prefer] : models.smart.filter((m) => !/lite/i.test(m)).slice(0, 3);
      const ctls = picks.map(() => new AbortController());
      const timer = setTimeout(() => ctls.forEach((c) => c.abort()), SMART_DEADLINE_MS);
      try {
        ({ model, data } = await Promise.any(picks.map((m, i) => geminiJson({ ...opts, tier: 'smart', prefer: m, signal: ctls[i].signal }))));
      } catch {
        return json({ timedOut: true }); // every pick failed or ran out of time
      } finally {
        clearTimeout(timer);
        ctls.forEach((c) => c.abort()); // stop the slower ones
      }
    }

    const glossary = (Array.isArray(data.glossary) ? data.glossary : [])
      .filter((g) => g && g.term && g.explanation)
      .slice(0, 80)
      .map((g) => ({
        term: String(g.term).slice(0, 60),
        aliases: (Array.isArray(g.aliases) ? g.aliases : []).map(String).slice(0, 6),
        full: String(g.full || '').slice(0, 80),
        short: String(g.short || '').slice(0, 100),
        explanation: String(g.explanation).slice(0, 300),
        why: String(g.why_it_matters || g.why || '').slice(0, 200),
      }));
    const checklist = (Array.isArray(data.checklist) ? data.checklist : [])
      .map((q) => String(q || '').trim())
      .filter(Boolean)
      .slice(0, 25)
      .map((q) => q.slice(0, 240));

    return json({
      model,
      otherBrief: String(data.other_brief || '').slice(0, 4000),
      ourBrief: String(data.our_brief || '').slice(0, 4000),
      checklist,
      followUps: pastCalls
        ? (Array.isArray(data.follow_ups) ? data.follow_ups : []).map((q) => String(q || '').trim()).filter(Boolean).slice(0, 3).map((q) => q.slice(0, 300))
        : [],
      glossary,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
