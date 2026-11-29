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
  await handle(mkReq({ stream: true, sid: 'test-sid-1', messages: [{ role: 'user', content: 'What has he built? Can we talk this weekend?' }] }), res, { env: ENV_FAKE, fetch: mkFetch(() => ({})) });
  const ev = lines(res);
  const steps = ev.filter((e) => e.type === 'step' && e.status === 'done').map((e) => e.tool);
  assert.deepEqual(steps, ['get_profile', 'search_projects', 'show_booking']);
  assert.ok(ev.every((e) => e.type !== 'step' || !/[{}]/.test(e.label + (e.detail || ''))), 'no raw JSON in step text');
  const reply = ev.find((e) => e.type === 'reply');
  assert.ok(reply.reply.includes('Fake answer'));
  assert.equal(reply.booking.day_preference, 'weekend');
  assert.match(reply.booking.url, /calendly\.com\/nissarnahfid\/nahfid-1-1\?utm_source=portfolio&utm_medium=chat/);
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

await test('real provider path: tool_calls -> tool results -> answer; tools sent; no Gmail, no Calendly in reply', async () => {
  calls.llm = [];
  const script = (b, i) => {
    if (i === 1) { assert.ok(Array.isArray(b.tools) && b.tools.length === 4); return { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'get_profile', arguments: '{"section":"experience"}' } }, { id: 'b', type: 'function', function: { name: 'show_booking', arguments: '{"day_preference":"saturday","reason":"Discuss the role"}' } }] }; }
    const toolMsgs = b.messages.filter((m) => m.role === 'tool');
    assert.equal(toolMsgs.length, 2);
    assert.match(toolMsgs[0].content, /388,000/);
    return { role: 'assistant', content: 'He built an admissions model on **388,000** decisions. Mail someone@example.com or https://calendly.com/nissarnahfid/nahfid-1-1 to talk.' };
  };
  const res = mkRes();
  await handle(mkReq({ sid: 'test-sid-3', messages: [{ role: 'user', content: 'Is he open to roles?' }] }), res, { env: { OPENROUTER_API_KEY: 'k' }, fetch: mkFetch(script) });
  assert.equal(res.code, 200);
  assert.equal(calls.llm.length, 2);
  assert.equal(calls.llm[0].model, 'google/gemma-4-31b-it:free');
  assert.ok(!/@|calendly/i.test(res.body.reply), res.body.reply);
  assert.equal(res.body.booking.day_preference, 'saturday');
  assert.equal(res.body.booking.reason, 'Discuss the role');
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

await test('second visitor message auto-shows booking once; not again when already shown', async () => {
  const msgs = [{ role: 'user', content: 'What is his stack?' }, { role: 'assistant', content: 'Python...' }, { role: 'user', content: 'Which cloud?' }];
  const res = mkRes();
  await handle(mkReq({ sid: 'test-sid-5', messages: msgs }), res, { env: ENV_FAKE, fetch: mkFetch(() => ({})) });
  assert.ok(res.body.booking, 'booking auto shown on 2nd message');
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
