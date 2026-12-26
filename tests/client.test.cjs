// Client test: loads index.html in jsdom, routes /api/chat to the real handler with the fake model.
const { JSDOM } = require('jsdom');
const assert = require('node:assert/strict');
const fs = require('fs');
const DEP = process.env.DEP;
(async () => {
  const { handle } = await import(DEP + '/api/chat.js');
  const html = fs.readFileSync(DEP + '/index.html', 'utf8').replace(/<script async src="https:\/\/www\.googletagmanager[^>]*><\/script>/, '');
  const events = [], beacons = [], opened = [];
  const dom = new JSDOM(html, { url: 'https://nahfid.vercel.app/', runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
      w.navigator.sendBeacon = (u, b) => { beacons.push(u); return true; };
      w.open = (u) => { opened.push(u); return {}; };
      w.TextDecoder = TextDecoder; w.ReadableStream = ReadableStream; w.Response = Response;
      w.fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        const chunks = [];
        const res = { status(c) { this.c = c; return this; }, json(b) { this.b = b; return this; }, setHeader() {}, write(c) { chunks.push(c); }, end() {} };
        await handle({ method: 'POST', headers: { 'x-forwarded-for': '5.5.5.5' }, body }, res, { env: { LLM_FAKE: '1' }, fetch: async () => new Response('<rss></rss>') });
        return new Response(chunks.join(''), { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
      };
    } });
  const w = dom.window, d = w.document;
  w.gtag = function () { events.push([arguments[1], arguments[2]]); };
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(d.getElementById('chatBook').textContent, 'Book a call');
  assert.equal(d.querySelector('#chatPanel img, #chatSuggest [data-book]'), null);
  assert.equal(d.querySelectorAll('#chatSuggest button').length, 4);
  assert.match(d.getElementById('chatNote').textContent, /Chats are saved/);
  d.querySelector('[data-open-chat]').click();
  assert.equal(d.activeElement.id, 'chatInput');
  // A call request should offer one direct link without forwarding the conversation.
  const inp = d.getElementById('chatInput'); inp.value = 'What has he built? Can we talk on Tuesday night?';
  inp.dispatchEvent(new w.Event('input'));
  d.getElementById('chatForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(d.querySelectorAll('#chatLog [role="status"]').length, 1);
  assert.ok(d.getElementById('chatSuggest').hidden);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(d.querySelector('#chatLog [role="status"]'), null);
  assert.deepEqual(events.filter(([name]) => name === 'chat_tool_used').map(([, props]) => props.tool_name),
    ['get_profile', 'search_projects', 'show_booking']);
  assert.equal(d.querySelector('.chat-msg.md strong').textContent, 'Fake answer');
  const links = d.querySelectorAll('#chatPanel a[href="/book"]');
  assert.equal(links.length, 2);
  assert.equal(d.querySelector('.chat-card'), links[1]);
  inp.value = 'unsubmitted text';
  for (const link of links) {
    assert.equal(link.target, '');
    assert.equal(link.search, '');
    assert.equal(link.hash, '');
    link.addEventListener('click', e => e.preventDefault(), {once: true});
    link.click();
    assert.equal(w.history.state.chatReturn.draft, inp.value);
    assert.equal(w.history.state.chatReturn.messages.length, 2);
    assert.equal(w.location.href, 'https://nahfid.vercel.app/');
    w.dispatchEvent(new w.PageTransitionEvent('pageshow', {persisted: true}));
    assert.equal(w.history.state.chatReturn, undefined);
    assert.equal(d.querySelectorAll('.chat-msg').length, 2);
  }
  assert.equal(opened.length, 0);
  assert.doesNotMatch(JSON.stringify(events), /Tuesday night|unsubmitted text/);
  assert.equal(events.filter(([name]) => name === 'booking_click').length, 2);
  const send = async (text) => {
    inp.value = text;
    d.getElementById('chatForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
  };
  w.fetch = async () => Response.json({error:'rate_limited'}, {status:429});
  await send('Try again');
  assert.equal(inp.value, 'Try again');
  assert.match(d.getElementById('chatLog').textContent, /hourly chat limit/);
  assert.equal(d.querySelectorAll('.chat-card').length, 1);
  let request;
  w.fetch = async (url, init) => {
    request = JSON.parse(init.body);
    return Response.json({reply:'<img src=x onerror=alert(1)> [link](https://example.org)'});
  };
  await send('Try again');
  assert.equal(request.messages.filter(m => m.content === 'Try again').length, 1);
  assert.equal(d.querySelector('.chat-msg img'), null);
  assert.equal(d.querySelector('.chat-msg a').href, 'https://example.org/');
  inp.focus();
  d.getElementById('chatClose').click();
  assert.ok(d.activeElement.matches('[data-open-chat]'));
  Object.defineProperty(d, 'visibilityState', { value: 'hidden', configurable: true });
  d.dispatchEvent(new w.Event('visibilitychange'));
  assert.ok(beacons.includes('/api/chat-log'));
  console.log('Chat client passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
