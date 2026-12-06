// During the call: concept cards, follow-up questions, guide coverage, call notes and the post-call recap.
import { checkPasscode, json, errorResponse, readBody, loadPrompt, fill, clip, geminiJson, geminiText, geminiStream } from '../lib/server.js';

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const list = (v) => (Array.isArray(v) ? v : []);

export async function POST(request) {
  const denied = checkPasscode(request);
  if (denied) return denied;
  try {
    const b = await readBody(request);
    const prefer = typeof b.model === 'string' ? b.model.slice(0, 80) : undefined;
    const common = {
      meeting_type: clip(b.meetingType || 'Sales discovery', 80),
      skill: clip(b.skill, 5000),
      other_label: clip(b.otherLabel || 'Other side', 40),
      other_brief: clip(b.otherBrief, 3000),
      about: clip(b.about, 1000) || '(not given)',
    };

    if (b.mode === 'concepts') {
      const prompt = fill(await loadPrompt('concepts'), {
        ...common,
        context: clip(b.context, b.contextMode === 'full' ? 60000 : 4000),
        latest: clip(b.latest, 2000),
        known: clip(list(b.known).join(', '), 4000),
      });
      const { model, fallback, data } = await geminiJson({ tier: 'fast', prompt, maxTokens: 500, temperature: 0.2, prefer });
      const cards = list(data.cards)
        .filter((c) => c && c.term && (c.what || c.explanation) && Number(c.relevance || 4) >= 4)
        .slice(0, 2)
        .map((c) => ({
          term: str(c.term, 60),
          full: str(c.full, 80),
          short: str(c.short, 100),
          what: str(c.what || c.explanation, 240),
          here: str(c.here, 240),
          quote: str(c.quote, 200),
          relevance: Number(c.relevance) || 4,
        }));
      return json({ model, fallback, cards });
    }

    if (b.mode === 'questions') {
      const prompt = fill(await loadPrompt('questions'), {
        ...common,
        our_brief: clip(b.ourBrief, 3000),
        summary: clip(b.summary, 2500),
        recent: clip(b.recent, b.contextMode === 'full' ? 60000 : 5000),
        asked: clip(list(b.asked).join('\n'), 3000) || '(none)',
        guide: list(b.guide).length ? list(b.guide).slice(0, 25).map((q) => '- ' + clip(q, 240)).join('\n') : '(none)',
      });
      return await geminiStream({ tier: b.quality === 'smart' ? 'smart' : 'fast', prompt, maxTokens: 500, temperature: 0.4, signal: request.signal, prefer });
    }

    if (b.mode === 'answer') {
      // Answers the other side's question from document passages the browser picked. No source, no card.
      const excerpts = list(b.excerpts).slice(0, 10).map((x) => ({ name: str(x && x.name, 120), tag: str(x && x.tag, 40), text: clip(x && x.text, 1500) }));
      if (!excerpts.length || !b.question) return json({ answerable: false });
      const prompt = fill(await loadPrompt('answer'), {
        ...common,
        question: clip(b.question, 500),
        recent: clip(b.recent, 2000),
        excerpts: excerpts.map((x) => `[${x.tag || 'Document'}] ${x.name}\n${x.text}`).join('\n\n---\n\n'),
      });
      const { model, fallback, data } = await geminiJson({ tier: 'fast', prompt, maxTokens: 300, temperature: 0, prefer });
      const names = excerpts.map((x) => x.name);
      const source = names.find((n) => n === str(data.source, 120)) || names.find((n) => n.toLowerCase() === String(data.source || '').trim().toLowerCase());
      const answer = str(data.answer, 200).trim();
      if (!data.answerable || !answer || !source) {
        // A question for the user that the documents don't cover: a line to hold the point, never a guess.
        const say = str(data.say, 160).trim();
        if (data.reason === 'not_in_docs' && say) return json({ model, fallback, answerable: false, notInDocs: true, say, followUp: str(data.follow_up, 100).trim() });
        return json({ model, fallback, answerable: false });
      }
      return json({ model, fallback, answerable: true, answer, source, support: str(data.support, 200) });
    }

    if (b.mode === 'coverage') {
      const items = list(b.items).slice(0, 30);
      if (!items.length) return json({ covered: [] });
      const prompt = fill(await loadPrompt('coverage'), {
        ...common,
        items: items.map((it) => `${it.id}: ${clip(it.q, 240)}`).join('\n'),
        said: clip(b.said, 3000),
      });
      const { model, fallback, data } = await geminiJson({ tier: 'fast', prompt, maxTokens: 150, temperature: 0, prefer });
      const ids = new Set(items.map((it) => String(it.id)));
      const covered = list(data.covered).map(String).filter((id) => ids.has(id));
      return json({ model, fallback, covered });
    }

    if (b.mode === 'notes' || b.mode === 'summary') {
      const cats = list(b.categories).slice(0, 8).map((c) => str(c, 40));
      const prompt = fill(await loadPrompt('summary'), {
        ...common,
        note_keys: cats.map((c) => JSON.stringify(c) + ': []').join(', '),
        previous: clip(b.previous, 1500),
        previous_notes: clip(JSON.stringify(b.previousNotes || {}), 3000),
        transcript: clip(b.transcript, 12000),
      });
      const { model, fallback, data } = await geminiJson({ tier: 'fast', prompt, maxTokens: 900, temperature: 0.2, prefer });
      const notes = {};
      cats.forEach((c) => { notes[c] = list(data.notes && data.notes[c]).map((x) => str(x, 160)).filter(Boolean).slice(0, 8); });
      const signals = list(data.signals)
        .filter((x) => x && (x.type === 'objection' || x.type === 'competitor') && x.quote)
        .slice(0, 6)
        .map((x) => ({ type: x.type, label: str(x.label, 60), quote: str(x.quote, 200) }));
      return json({ model, fallback, summary: str(data.summary, 1200), notes, signals });
    }

    if (b.mode === 'recap') {
      // Structured, so each section can be edited on its own in the app.
      const cats = list(b.categories).slice(0, 8).map((c) => str(c, 40));
      const lines = (v) => (list(v).length ? list(v).slice(0, 20).map((q) => '- ' + clip(q, 240)).join('\n') : '(none)');
      const prompt = fill(await loadPrompt('recap'), {
        ...common,
        note_keys: cats.map((c) => JSON.stringify(c) + ': []').join(', '),
        their_questions: lines(b.theirQuestions),
        doc_answered: lines(b.docAnswered),
        not_in_docs: lines(b.notInDocs),
        call_with: str(b.callWith, 120) || '(not given)',
        summary: clip(b.summary, 1500),
        notes: clip(JSON.stringify(b.notes || {}), 4000),
        transcript: clip(b.transcript, 40000),
      });
      const { model, fallback, data } = await geminiJson({ tier: 'smart', prompt, maxTokens: 1200, temperature: 0.2, prefer });
      const notes = {};
      cats.forEach((c) => { notes[c] = list(data.notes && data.notes[c]).map((x) => str(x, 160)).filter(Boolean).slice(0, 10); });
      const openQuestions = list(data.open_questions).map((x) => str(x, 160)).filter(Boolean).slice(0, 10);
      return json({ model, fallback, title: str(data.title, 80).trim(), summary: str(data.summary, 1200), notes, openQuestions });
    }

    return json({ error: 'Unknown mode.' }, 400);
  } catch (e) {
    return errorResponse(e);
  }
}
