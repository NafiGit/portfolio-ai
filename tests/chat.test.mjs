// Offline tests for api/chat.js. Run: node tests/chat.test.mjs (from deploy/)
import assert from 'node:assert/strict';
import { handle } from '../api/chat.js';

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>What is RAG and why every AI app uses it</title><link>https://blogllm.com/p/rag</link><description><![CDATA[Retrieval augmented generation explained.]]></description><pubDate>Sun, 29 Nov 2026 08:00:00 GMT</pubDate></item>
<item><title>Loop vs graph engineering for agents</title><link>https://blogllm.com/p/loop-vs-graph</link><description>When to use which.</description><pubDate>Sat, 28 Nov 2026 08:00:00 GMT</pubDate></item>
</channel></rss>`;

function mkReq(body, ip = '1.1.1.' + Math.floor(Math.random() * 250)) { return { method: 'POST', body, headers: { 'x-forwarded-for': ip } }; }
function mkRes() {
  const r = { code: 200, chunks: [], headers: {}, ended: false, json: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; r.ended = true; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.write = (c) => { r.chunks.push(c); return true; };
  r.end = () => { r.ended = true; return r; };
  Object.defineProperty(r, 'statusCode', { set(v) { r.code = v; }, get() { return r.code; } });
  return r;
}
const calls = { resend: 0, llm: [], rss: 0 };
function mkFetch(llmScript) {
  return async (url, init = {}) => {
    if (url.includes('rss.xml')) { calls.rss++; return new Response(RSS, { status: 200 }); }
    if (url.includes('api.resend.com')) { calls.resend++; calls.lastResend = JSON.parse(init.body); return new Response('{}', { status: 200 }); }
    if (url.includes('/chat/completions')) {
      const b = JSON.parse(init.body); calls.llm.push(b);
      const step = llmScript(b, calls.llm.length);
      if (step.status && step.status !== 200) return new Response(step.text || 'err', { status: step.status });
      return new Response(JSON.stringify({ model: 'mock-model', choices: [{ message: step }] }), { status: 200 });
    }
    throw new Error('unexpected fetch ' + url);
  };
}
const ENV_FAKE = { LLM_FAKE: '1', RESEND_API_KEY: 'x', CHAT_NOTIFY_TO: 'to@example.com' };
const lines = (res) => res.chunks.join('').trim().split('\n').map((l) => JSON.parse(l));
let n = 0; const test = async (name, fn) => { await fn(); n++; console.log('ok', name); };

await test('fake model: tools run, streaming steps, booking on intent, alert email with tools', async () => {
  const res = mkRes();
  await handle(mkReq({ stream: true, sid: 'test-sid-1', messages: [{ role: 'user', content: 'What has he built? Can we talk on Tuesday night?' }] }), res, { env: ENV_FAKE, fetch: mkFetch(() => ({})) });
  const ev = lines(res);
  const steps = ev.filter((e) => e.type === 'step' && e.status === 'done').map((e) => e.tool);
  assert.deepEqual(steps, ['get_profile', 'search_projects', 'show_booking']);
  assert.ok(ev.every((e) => e.type !== 'step' || !/[{}]/.test(e.label + (e.detail || ''))), 'no raw JSON in step text');
  const reply = ev.find((e) => e.type === 'reply');
  assert.ok(reply.reply.includes('Fake answer'));
  assert.deepEqual(reply.booking, { url: '/book' });
  assert.equal(ev[ev.length - 1].type, 'done');
  assert.equal(calls.resend, 1);
  assert.match(calls.lastResend.text, /Tools used: get_profile, search_projects, show_booking/);
  assert.match(calls.lastResend.text, /Booking card shown: yes/);
});

await test('json mode + blog search via RSS', async () => {
  const res = mkRes();
  await handle(mkReq({ sid: 'test-sid-2', messages: [{ role: 'user', content: 'Has he written about RAG?' }] }), res, { env: ENV_FAKE, fetch: mkFetch(() => ({})) });
  assert.equal(res.code, 200);
  const blog = res.body.steps.find((s) => s.tool === 'search_blogllm');
  assert.ok(blog && /RAG/.test(blog.detail), 'blog hit listed');
  assert.equal(res.body.booking, null, 'no booking on a pure factual first question');
});

await test('provider tool calls use the local booking page and omit contact details', async () => {
  calls.llm = [];
  const script = (b, i) => {
    if (i === 1) {
      assert.equal(b.tools.length, 4);
      const booking = b.tools.find(t => t.function.name === 'show_booking');
      assert.deepEqual(booking.function.parameters.properties, {});
      assert.match(b.messages[0].content, /any day, at any hour/);
      return { role: 'assistant', content: null, tool_calls: [
        { id: 'a', type: 'function', function: { name: 'get_profile', arguments: '{"section":"experience"}' } },
        { id: 'b', type: 'function', function: { name: 'show_booking', arguments: '{"url":"https://example.org","reason":"private"}' } },
      ] };
    }
    const toolMsgs = b.messages.filter((m) => m.role === 'tool');
    assert.equal(toolMsgs.length, 2);
    assert.match(toolMsgs[0].content, /LightGBM.*later intake cycles/);
    return { role: 'assistant', content: 'He built an admissions model with **LightGBM**. Mail someone@example.com to talk.' };
  };
  const res = mkRes();
  await handle(mkReq({ sid: 'test-sid-3', messages: [{ role: 'user', content: 'Is he open to roles?' }] }), res, { env: { OPENROUTER_API_KEY: 'k' }, fetch: mkFetch(script) });
  assert.equal(res.code, 200);
  assert.equal(calls.llm.length, 2);
  assert.equal(calls.llm[0].model, 'google/gemma-4-31b-it:free');
  assert.doesNotMatch(res.body.reply, /@/);
  assert.deepEqual(res.body.booking, { url: '/book' });
});

await test('provider rejects tools (400) -> server-side retrieval fallback answers', async () => {
  calls.llm = [];
  const script = (b) => (b.tools ? { status: 400, text: 'tools not supported' } : (assert.match(b.messages[0].content, /Facts retrieved/), { role: 'assistant', content: 'Fallback answer from retrieved facts.' }));
  const res = mkRes();
  await handle(mkReq({ sid: 'test-sid-4', messages: [{ role: 'user', content: 'Tell me about his research papers' }] }), res, { env: { OPENROUTER_API_KEY: 'k' }, fetch: mkFetch(script) });
  assert.equal(res.code, 200);
  assert.equal(res.body.reply, 'Fallback answer from retrieved facts.');
  assert.ok(res.body.steps.some((s) => s.label === 'Checked his research'));
});

await test('research and project lookups agree on the Zooni contribution and distinguish the two BlogLLM date ranges', async () => {
  calls.llm = [];
  const script = (b, round) => {
    if (round === 1) return { role: 'assistant', content: null, tool_calls: [
      { id: 'speech', type: 'function', function: { name: 'search_projects', arguments: '{"query":"Zooni voice model"}' } },
      { id: 'papers', type: 'function', function: { name: 'get_profile', arguments: '{"section":"research"}' } },
      { id: 'growth', type: 'function', function: { name: 'search_projects', arguments: '{"query":"BlogLLM Instagram growth"}' } },
    ] };
    const [speech, papers, growth] = b.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
    assert.equal(speech.results[0].name, 'Zooni');
    assert.equal(speech.results[0].url, 'https://zooni.learnkashmiri.workers.dev/');
    for (const facts of [speech.results[0].desc, JSON.stringify(papers.data)]) {
      assert.match(facts, /helped optimize the training pipeline for the Kashmiri voice model/);
    }
    assert.equal(growth.results[0].name, 'BlogLLM');
    assert.match(growth.results[0].desc, /73 on 29 November to 619 on 26 December 2026/);
    assert.match(growth.results[0].desc, /26 November to 25 December 2026.*87,581 views, 1,073 saves and 354 shares/);
    return { role: 'assistant', content: 'He helped optimize the training pipeline.' };
  };
  const res = mkRes();
  await handle(mkReq({ messages: [{ role: 'user', content: 'How did he contribute to Zooni and BlogLLM?' }] }), res, { env: { OPENROUTER_API_KEY: 'k' }, fetch: mkFetch(script) });
  assert.equal(res.code, 200);
  assert.equal(calls.llm.length, 2);
});

await test('research separates first-author IEEE work, preprint bylines and Kashmiri coverage', async () => {
  calls.llm = [];
  const script = (body, round) => {
    if (round === 1) return { role: 'assistant', content: null, tool_calls: [
      { id: 'work', type: 'function', function: { name: 'get_profile', arguments: '{"section":"research"}' } },
      { id: 'credits', type: 'function', function: { name: 'get_profile', arguments: '{"section":"authorship"}' } },
      { id: 'redis', type: 'function', function: { name: 'search_projects', arguments: '{"query":"freelance redis fashion"}' } },
    ] };
    const [research, credits, work] = body.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
    assert.doesNotMatch(JSON.stringify(research.data), /Malik|Iqbal/);
    const ieee = research.data.filter(p => p.venue?.startsWith('IEEE'));
    assert.deepEqual(ieee.map(p => p.role), ['First author', 'First author']);
    assert.match(ieee[0].title, /AWS for Cryptojacking/);
    assert.match(ieee[1].title, /Navigating the Cloud/);
    assert.equal(research.data.filter(p => p.role === 'Co-author').length, 4);
    assert.match(research.data.find(item => item.url.includes('etvbharat.com')).note, /Kashmiri/);
    const order = credits.data.join(' ');
    assert.match(order, /KS-PRET-5M: Malik, Nissar\./);
    assert.match(order, /Koshur Pixel: Malik, Iqbal, Nissar\./);
    assert.match(order, /Koshur Diacritizer and BharatSetu: Malik, Nissar, Iqbal\./);
    assert.equal(work.results[0].name, 'ruluka.com');
    assert.match(work.results[0].kind, /Freelance/);
    assert.match(work.results[0].desc, /Redis.*cache search results.*fashion/);
    return { role: 'assistant', content: 'Nahfid was first author on both IEEE papers.' };
  };
  const res = mkRes();
  await handle(mkReq({ messages: [{ role: 'user', content: 'What did he publish, who co-authored it, and what did he freelance on?' }] }), res, { env: { OPENROUTER_API_KEY: 'k' }, fetch: mkFetch(script) });
  assert.equal(res.code, 200);
  assert.equal(calls.llm.length, 2);
});

await test('Nbyula lookups distinguish the evaluation, production fixes, launches and prototypes', async () => {
  calls.llm = [];
  const script = (b, round) => {
    if (round === 1) return { role: 'assistant', content: null, tool_calls: [
      { id: 'roles', type: 'function', function: { name: 'get_profile', arguments: '{"section":"experience"}' } },
      { id: 'work', type: 'function', function: { name: 'search_projects', arguments: '{"query":"Nbyula"}' } },
      { id: 'browser', type: 'function', function: { name: 'search_projects', arguments: '{"query":"browser agent"}' } },
    ] };
    const [experience, work, browser] = b.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
    const jobs = experience.data.filter(job => job.org.startsWith('Nbyula'));
    assert.deepEqual(jobs.map(job => job.when), ['Jan 2026 to now', 'Dec 2024 to Jan 2026']);
    const current = jobs[0].points.join(' ');
    assert.match(current, /GEPA.*F1 rose from 0\.84 to 0\.988 on 283 reviewed examples.*separate audit.*legitimate posts/);
    assert.match(current, /GMAT prep.*3,821 questions, 162 lessons and 6 mock tests/);
    assert.match(current, /GRE practice.*development version/);
    assert.match(current, /Prototyped a desktop client.*preview of proposed merges/);
    assert.match(current, /separate experiment.*LightGBM/);
    assert.equal(work.results[0].url, 'https://nbyula.com');
    assert.match(browser.results[0].kind, /prototype/);
    assert.match(browser.results[0].desc, /real forms.*saved progress.*stopped before submission.*resume after a restart/);
    assert.doesNotMatch(JSON.stringify(jobs), /opens a pull request|metered API|83%|shipped an internal desktop/i);
    return { role: 'assistant', content: 'He helped launch GMAT prep and tested a browser prototype.' };
  };
  const res = mkRes();
  await handle(mkReq({ messages: [{ role: 'user', content: 'What did he ship at Nbyula?' }] }), res, { env: { OPENROUTER_API_KEY: 'k' }, fetch: mkFetch(script) });
  assert.equal(res.code, 200);
  assert.equal(calls.llm.length, 2);
});

await test('factual follow-ups and repeat requests do not create extra booking links', async () => {
  const msgs = [{ role: 'user', content: 'What is his stack?' }, { role: 'assistant', content: 'Python...' }, { role: 'user', content: 'Which cloud?' }];
  const res = mkRes();
  await handle(mkReq({ sid: 'test-sid-5', messages: msgs }), res, { env: ENV_FAKE, fetch: mkFetch(() => ({})) });
  assert.equal(res.body.booking, null);
  msgs.push({ role: 'assistant', content: 'AWS' }, { role: 'user', content: 'Can we book a call?' });
  const res2 = mkRes();
  await handle(mkReq({ sid: 'test-sid-6', booking_shown: true, messages: msgs }), res2, { env: ENV_FAKE, fetch: mkFetch(() => ({})) });
  assert.equal(res2.body.booking, null);
});

await test('max 5 tool rounds then answers', async () => {
  calls.llm = [];
  const script = (b) => (b.tools ? { role: 'assistant', content: null, tool_calls: [{ id: 'x' + calls.llm.length, type: 'function', function: { name: 'search_projects', arguments: '{"query":"agents"}' } }] } : { role: 'assistant', content: 'done after rounds' });
  const res = mkRes();
  await handle(mkReq({ sid: 'test-sid-7', messages: [{ role: 'user', content: 'agents?' }] }), res, { env: { GROQ_API_KEY: 'k' }, fetch: mkFetch(script) });
  assert.equal(res.code, 200);
  assert.equal(calls.llm.filter((b) => b.tools).length, 5);
  assert.equal(calls.llm[0].model, 'openai/gpt-oss-120b');
});

await test('guards: 1000-char cap, per-IP 15/hr, no key', async () => {
  const r1 = mkRes();
  await handle(mkReq({ messages: [{ role: 'user', content: 'x'.repeat(1001) }] }), r1, { env: ENV_FAKE, fetch: mkFetch(() => ({})) });
  assert.equal(r1.code, 413);
  let last;
  for (let i = 0; i < 16; i++) { last = mkRes(); await handle(mkReq({ messages: [{ role: 'user', content: 'hi' }] }, '9.9.9.9'), last, { env: ENV_FAKE, fetch: mkFetch(() => ({})) }); }
  assert.equal(last.code, 429);
  const r3 = mkRes();
  await handle(mkReq({ messages: [{ role: 'user', content: 'hi' }] }), r3, { env: {}, fetch: mkFetch(() => ({})) });
  assert.equal(r3.code, 500); assert.equal(r3.body.error, 'no_model_key');
});

await test('custom LLM_BASE_URL provider is used', async () => {
  calls.llm = []; let hit = '';
  const f = mkFetch(() => ({ role: 'assistant', content: 'hi' }));
  const res = mkRes();
  await handle(mkReq({ messages: [{ role: 'user', content: 'hello' }] }), res, { env: { LLM_BASE_URL: 'https://example.test/v1/', LLM_API_KEY: 'k', LLM_MODEL: 'm1' }, fetch: async (u, i) => { if (u.includes('/chat/completions')) hit = u; return f(u, i); } });
  assert.equal(hit, 'https://example.test/v1/chat/completions');
  assert.equal(calls.llm[0].model, 'm1');
});

console.log(n, 'tests passed');
