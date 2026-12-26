import assert from 'node:assert/strict';
import test from 'node:test';
import {createBookingHandler} from '../api/book.js';

const env = {CHAT_NOTIFY_TO: 'owner@example.com', RESEND_API_KEY: 'fake-test-key'};
const initial = Date.parse('2026-12-27T08:20:17Z');
const request = {
  start: '2026-12-31T18:28:00.000Z', timeZone: 'America/New_York',
  email: 'alex+call@example.org', reason: 'Discuss speech research', website: '',
};
const accepted = () => Response.json({id: 'mock-id'});

function fixture({respond = accepted, config = env} = {}) {
  const calls = [];
  let stamp = initial;
  const handler = createBookingHandler({
    env: config, now: () => stamp,
    send: async (url, options) => {
      calls.push({url, ...options, message: JSON.parse(options.body)});
      return respond();
    },
  });

  async function post(body = request, headers = {}, method = 'POST') {
    const req = {
      method, body,
      headers: {
        'content-type': 'application/json; charset=utf-8', 'x-forwarded-for': '192.0.2.5',
        host: 'nahfid.vercel.app', origin: 'https://nahfid.vercel.app', ...headers,
      },
    };
    const res = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.code = code; return this; },
      json(value) { this.body = value; },
    };
    await handler(req, res);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    if (method !== 'POST') assert.equal(res.headers.Allow, 'POST');
    return [res.code, res.body];
  }
  return {calls, post, advance: ms => stamp += ms};
}

const success = [200, {ok: true}];
const failed = [502, {error: 'notification_failed'}];
const limited = [429, {error: 'rate_limited'}];
const calendar = message => Buffer.from(message.attachments[0].content, 'base64').toString();

test('notifies only the host, uses visitor reply-to and shows both dates across midnight in India', async () => {
  const {calls, post} = fixture();
  assert.deepEqual(await post(Buffer.from(JSON.stringify(request))), success);
  assert.equal(calls.length, 1);
  const [{url, headers, method, message, signal, redirect}] = calls;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(method, 'POST');
  assert.equal(redirect, 'error');
  assert.ok(signal instanceof AbortSignal);
  assert.equal(headers.Authorization, 'Bearer fake-test-key');
  assert.match(headers['Idempotency-Key'], /^booking-[a-f\d]{64}$/);
  assert.deepEqual(message.to, [env.CHAT_NOTIFY_TO]);
  assert.equal(message.reply_to, request.email);
  assert.ok(!message.cc && !message.bcc && !message.html);
  assert.match(message.from, /<chat@updates.blogllm.com>$/);
  assert.match(message.subject, /15-minute call request.*11:58 pm.*IST/i);
  assert.match(message.text, /Discuss speech research/);
  assert.match(message.text, /India \(IST\)\n.*31 Dec.*2026.*11:58 pm.*1 Jan.*2027.*12:13 am/i);
  assert.match(message.text, /Visitor \(America\/New_York\)\n.*1:28 pm.*1:43 pm/i);
  assert.equal(message.attachments[0].filename, 'call-request.ics');
  const ics = calendar(message);
  assert.match(ics, /DTSTART:20261231T182800Z\r\nDTEND:20261231T184300Z/);
  assert.match(ics, /STATUS:TENTATIVE/);
  assert.doesNotMatch(ics, /ATTENDEE|METHOD:REQUEST|ORGANIZER/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('uses actual elapsed minutes across the fall-back hour and escapes untrusted calendar text', async () => {
  const {post, calls} = fixture();
  const reason = 'Quotation, hello; a\\b\r\nATTENDEE:mailto:test@example.org ' + 'گُل🌷'.repeat(33);
  assert.deepEqual(await post({...request, start: '2027-11-07T05:53Z', reason}), success);
  const {message} = calls[0];
  assert.match(message.text, /1:53 am GMT-4 to .*1:08 am GMT-5/i);
  const ics = calendar(message);
  assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.doesNotMatch(ics, /\r\nATTENDEE:|\uFFFD/);
  const unfolded = ics.replaceAll('\r\n ', '');
  assert.ok(unfolded.includes('DESCRIPTION:Quotation\\, hello\\; a\\\\b ATTENDEE:mailto:test@example.org ' + 'گُل🌷'.repeat(33)));
});

test('any future minute, including Sunday, the next minute, and years ahead', async () => {
  const {post} = fixture();
  for (const start of ['2026-12-27T08:21Z', '2026-12-28T00:01:00Z', '2037-05-01T10:47:00.000Z']) {
    assert.deepEqual(await post(JSON.stringify({...request, start, timeZone: 'UTC'})), success);
  }
});

test('rejects cross-site, oversized, malformed or bot requests before sending', async () => {
  const {post, calls} = fixture();
  assert.deepEqual(await post(request, {}, 'GET'), [405, {error: 'method_not_allowed'}]);
  for (const [body, headers] of [
    [request, {'content-type': 'text/plain'}], [request, {origin: 'https://example.org'}],
    [request, {'sec-fetch-site': 'cross-site'}], ['{'], [null], [[]], ['"string"'],
    [{...request, website: 'http://spam.example'}], [{...request, extra: 'a'.repeat(8193)}],
  ]) {
    assert.deepEqual(await post(body, headers), [400, {error: 'invalid_request'}]);
  }
  assert.equal(calls.length, 0);
});

test('validates whole UTC minutes, real dates, zones, addresses and short reasons', async () => {
  const {post, calls, advance} = fixture();
  advance(43_000);
  for (const [key, code, values] of [
    ['start', 'invalid_start', [null, '2027-02-29T10:00Z', '2027-01-01T24:00Z', '2027-01-01T00:00:01Z',
      '2027-01-01T00:00:00.001Z', '2027-01-01T00:00', '2027-01-01T00:00+05:30']],
    ['start', 'past_start', ['2026-12-27T08:21Z', '2026-12-27T08:20Z']],
    ['timeZone', 'invalid_time_zone', [null, {}, '', '+05:30', 'Mars/Olympus', 'UTC\r\n']],
    ['email', 'invalid_email', [null, {}, {toString: 'not callable'}, [], 'not-an-email', 'bad..one@invalid.test', 'test@bad-.org',
      'x@example.org,b@example.org', 'a@b', 'test@example.org\r\nBcc:other@example.org', 'x'.repeat(65) + '@host.org']],
    ['reason', 'invalid_reason', [null, [], '', '  ', '\0', 'x'.repeat(301)]],
  ]) {
    for (const value of values) {
      assert.deepEqual(await post({...request, [key]: value}), [400, {error: code}], key + ' ' + JSON.stringify(value));
    }
  }
  assert.equal(calls.length, 0);
});

test('missing configuration and delivery failures are explicit and private', async () => {
  for (const config of [{}, {...env, CHAT_NOTIFY_TO: ''}, {...env, RESEND_API_KEY: ' '}]) {
    const {post, calls} = fixture({config});
    assert.deepEqual(await post(), [503, {error: 'booking_unavailable'}]);
    assert.equal(calls.length, 0);
  }
  for (const respond of [
    () => { throw new Error('private details'); },
    () => new Response('private details', {status: 401}),
    () => new Response('bad JSON'), () => Response.json({}), () => Response.json({id: '  '}),
    () => Response.json({id: 'id', error: 'private details'}),
  ]) {
    assert.deepEqual(await fixture({respond}).post(), failed);
  }
  assert.deepEqual(await fixture({respond: () => new Response('', {status: 429})}).post(), limited);
});

test('coalesces simultaneous requests, accepts safe retries and keeps provider keys stable across instances', async () => {
  let tries = 0;
  const {calls, post, advance} = fixture({respond: () => ++tries === 1 ? new Response('', {status: 500}) : accepted()});
  assert.deepEqual(await Promise.all([post(), post()]), [failed, failed]);
  assert.equal(calls.length, 1);
  advance(91_000);
  assert.deepEqual(await post({...request, start: '2026-12-31T18:28Z', reason: ' Discuss  speech research '}), success);
  assert.deepEqual(await post(), success);
  assert.equal(calls.length, 2);
  const other = fixture();
  other.advance(180_000);
  assert.deepEqual(await other.post(), success);
  for (const retry of [calls[1], other.calls[0]]) {
    assert.equal(retry.headers['Idempotency-Key'], calls[0].headers['Idempotency-Key']);
    assert.equal(retry.body, calls[0].body);
  }
  assert.deepEqual(await post({...request, reason: 'A different request'}), success);
  assert.notEqual(calls[2].headers['Idempotency-Key'], calls[0].headers['Idempotency-Key']);
});

test('bounds requests per IP and instance, counts failed attempts and releases capacity after an hour', async () => {
  const {calls, post, advance} = fixture();
  const book = (ip, number) => post({...request, reason: 'Call ' + number}, {'x-vercel-forwarded-for': '192.0.2.' + ip});
  for (let i = 0; i < 30; i++) assert.deepEqual(await book(Math.floor(i / 5), i), success);
  assert.deepEqual(await book(99, 31), limited);
  assert.equal(calls.length, 30);
  advance(3_600_000);
  assert.deepEqual(await book(0, 31), success);
  const failing = fixture({respond: () => new Response('', {status: 503})});
  for (let i = 0; i < 5; i++) assert.deepEqual(await failing.post(), failed);
  assert.deepEqual(await failing.post(), limited);
  assert.equal(failing.calls.length, 5);
});
