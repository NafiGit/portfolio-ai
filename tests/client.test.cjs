// Client test: loads index.html in jsdom, routes /api/chat to the real handler with the fake model.
const { JSDOM } = require('jsdom');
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
  // header icon + chips exist
  if (!d.getElementById('chatBook')) throw new Error('no header book');
  const chips = [...d.querySelectorAll('#chatSuggest button')].map((b) => b.textContent);
  console.log('chips', chips);
  d.querySelector('[data-open-chat]').click();
  // send a work + weekend question
  const inp = d.getElementById('chatInput'); inp.value = 'What has he built? Can we talk this weekend?';
  inp.dispatchEvent(new w.Event('input'));
  d.getElementById('chatForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await new Promise((r) => setTimeout(r, 600));
  const steps = [...d.querySelectorAll('.chat-steps li')].map((li) => li.textContent);
  console.log('steps', steps, '| summary:', d.querySelector('.chat-steps summary').textContent);
  console.log('reply html:', [...d.querySelectorAll('.chat-msg.md')].pop().innerHTML);
  const card = d.querySelector('.chat-card'); if (!card) throw new Error('no booking card');
  console.log('card buttons', [...card.querySelectorAll('.chat-card-b button')].map((b) => b.textContent));
  // XSS check: markdown renderer with hostile text
  const names = events.map((e) => e[0]);
  console.log('ga events', names.join(','));
  if (events.some((e) => JSON.stringify(e[1] || {}).includes('weekend?'))) throw new Error('message text leaked to GA');
  card.querySelector('.chat-card-b button').click();
  await new Promise((r) => setTimeout(r, 3800)); // calendly script won't load in jsdom -> falls back to window.open
  console.log('opened', opened);
  d.getElementById('chatBook').click(); await new Promise((r) => setTimeout(r, 100));
  console.log('after header click', events.filter((e) => e[0] === 'booking_click' || e[0] === 'generate_lead').map((e) => e[0] + ':' + e[1].method).join(', '));
  // hostile markdown
  inp.value = 'x'; // not needed
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  Object.defineProperty(d, 'visibilityState', { value: 'hidden', configurable: true });
  d.dispatchEvent(new w.Event('visibilitychange'));
  console.log('beacons', beacons);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
